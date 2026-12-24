import csv, datetime, hashlib, json, os, sqlite3, sys, time

ROOT = r"D:\_ai_temp\kelde-931"
DB = os.path.join(ROOT, "baseline", "prod-v41-snapshot.db")
SRC_ROOT = r"G:\LC\AI产出\闭式冷却塔零件装配库"
BACKUP_ROOT = os.path.join(ROOT, "backup", "legacy-library")
EVID = os.path.join(ROOT, "evidence")
PROGRESS = os.path.join(ROOT, "test-work", "legacy-backup-progress.log")
os.makedirs(BACKUP_ROOT, exist_ok=True)
os.makedirs(EVID, exist_ok=True)
os.makedirs(os.path.dirname(PROGRESS), exist_ok=True)

def log(msg):
    line = f"{datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')} {msg}"
    print(line, flush=True)
    with open(PROGRESS, "a", encoding="utf-8") as f:
        f.write(line + "\n")

def norm(p):
    return os.path.normcase(os.path.abspath(p))

def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1024 * 1024), b""):
            h.update(b)
    return h.hexdigest()

if os.path.exists(PROGRESS):
    os.remove(PROGRESS)
t_start = time.time()
log("start")

# 1) DB legacy index
con = sqlite3.connect("file:" + DB.replace("\\", "/") + "?mode=ro", uri=True)
cur = con.cursor()
cols = [r[1] for r in cur.execute("PRAGMA table_info(library_files)").fetchall()]
rows = cur.execute("SELECT id,path,dir,name,ext,size_bytes,modified_at,category,category_source,scanned_at,root,summary,keywords,generation_id FROM library_files").fetchall()
db_records = []
by_norm = {}
dup_db = []
for r in rows:
    d = dict(zip(["id","path","dir","name","ext","size_bytes","modified_at","category","category_source","scanned_at","root","summary","keywords","generation_id"], r))
    key = norm(d["path"])
    if key in by_norm:
        dup_db.append(d["path"])
    by_norm[key] = d
    db_records.append(d)
dir_rows = cur.execute("SELECT path,generation_id,parent,name,direct_files,total_files,total_bytes FROM library_dirs").fetchall()
con.close()
log(f"db library_files={len(db_records)} unique_norm={len(by_norm)} dup={len(dup_db)} library_dirs={len(dir_rows)}")

# 2) Walk actual source read-only
actual = []
symlinks = []
walk_errors = []
dir_count = 0
if not os.path.isdir(SRC_ROOT):
    log("SOURCE_ROOT_MISSING")
    sys.exit(2)
for base, dirs, files in os.walk(SRC_ROOT, topdown=True, followlinks=False, onerror=lambda e: walk_errors.append(str(e))):
    dir_count += 1
    keep_dirs = []
    for d in dirs:
        p = os.path.join(base, d)
        try:
            is_link = os.path.islink(p) or (hasattr(os.path, "isjunction") and os.path.isjunction(p))
        except OSError:
            is_link = False
        if is_link:
            symlinks.append({"type": "dir_link", "path": os.path.relpath(p, SRC_ROOT).replace("\\", "/"), "abs": p})
        else:
            keep_dirs.append(d)
    dirs[:] = keep_dirs
    for fn in files:
        p = os.path.join(base, fn)
        rel = os.path.relpath(p, SRC_ROOT).replace("\\", "/")
        try:
            st = os.lstat(p)
            if os.path.islink(p):
                symlinks.append({"type": "file_link", "path": rel, "abs": p})
                continue
            if not os.path.isfile(p):
                symlinks.append({"type": "non_regular", "path": rel, "abs": p})
                continue
            actual.append({
                "rel": rel, "abs": p, "size": st.st_size, "mtime_ns": st.st_mtime_ns,
                "ext": os.path.splitext(fn)[1].lower().lstrip("."), "name": fn, "norm": norm(p)
            })
        except Exception as ex:
            walk_errors.append(f"{rel}: {ex}")
log(f"walk dirs={dir_count} actual_files={len(actual)} bytes={sum(a['size'] for a in actual)} symlinks={len(symlinks)} walk_errors={len(walk_errors)}")

# index matching
db_norm_to_rec = by_norm
actual_norm = set(a["norm"] for a in actual)
for a in actual:
    rec = db_norm_to_rec.get(a["norm"])
    a["indexed"] = rec is not None
    a["db_id"] = rec["id"] if rec else None
    a["db_name"] = rec["name"] if rec else None
    a["db_ext"] = rec["ext"] if rec else None
    a["db_size_bytes"] = rec["size_bytes"] if rec else None
missing_indexed = [d for d in db_records if norm(d["path"]) not in actual_norm]
unindexed = [a for a in actual if not a["indexed"]]
log(f"indexed_existing={sum(1 for a in actual if a['indexed'])} indexed_missing={len(missing_indexed)} unindexed_actual={len(unindexed)}")

# duplicate actual file content (by sha later) and byte counts
# 3) Copy + hash source -> backup
CSV_FIELDS = ["relative_path","absolute_path","size_bytes","sha256","extension","indexed_in_old_db","readable","copy_status","source_mtime_ns","db_id","db_name","db_ext","db_size_bytes"]
errors = []
backed = []
copy_failed = []
read_failed = []
source_changed = []
hash_start = time.time()
last_log = time.time()
for i, a in enumerate(actual, 1):
    src = a["abs"]
    dst = os.path.join(BACKUP_ROOT, *a["rel"].split("/"))
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    try:
        st_before = os.stat(src)
    except Exception as ex:
        read_failed.append({"path": a["rel"], "error": f"stat: {ex}"})
        a.update(sha256="", readable=False, copy_status="read_failed", err=str(ex))
        continue
    h = hashlib.sha256()
    try:
        with open(src, "rb") as fin, open(dst, "wb") as fout:
            while True:
                chunk = fin.read(1024 * 1024)
                if not chunk:
                    break
                h.update(chunk)
                fout.write(chunk)
        src_sha = h.hexdigest()
    except Exception as ex:
        read_failed.append({"path": a["rel"], "error": str(ex)})
        a.update(sha256="", readable=False, copy_status="read_failed", err=str(ex))
        try:
            if os.path.exists(dst): os.remove(dst)
        except Exception:
            pass
        continue
    # verify destination
    try:
        dst_size = os.path.getsize(dst)
        dst_sha = sha256_file(dst)
        st_after = os.stat(src)
    except Exception as ex:
        copy_failed.append({"path": a["rel"], "error": f"verify: {ex}"})
        a.update(sha256=src_sha, readable=True, copy_status="copy_failed", err=str(ex))
        continue
    if dst_size != st_before.st_size or dst_sha != src_sha:
        copy_failed.append({"path": a["rel"], "error": f"mismatch src={st_before.st_size}/{src_sha} dst={dst_size}/{dst_sha}"})
        a.update(sha256=src_sha, readable=True, copy_status="copy_failed", err="hash mismatch")
        continue
    if st_after.st_size != st_before.st_size or st_after.st_mtime_ns != st_before.st_mtime_ns:
        source_changed.append({"path": a["rel"], "before": [st_before.st_size, st_before.st_mtime_ns], "after": [st_after.st_size, st_after.st_mtime_ns]})
    # preserve mtime
    try:
        os.utime(dst, ns=(st_before.st_atime_ns, st_before.st_mtime_ns))
    except OSError:
        pass
    a.update(sha256=src_sha, readable=True, copy_status="backed_up", dest_size=dst_size, dest_sha256=dst_sha)
    backed.append(a)
    if i % 200 == 0 or time.time() - last_log > 15:
        log(f"progress {i}/{len(actual)} backed={len(backed)} read_failed={len(read_failed)} copy_failed={len(copy_failed)} elapsed={time.time()-hash_start:.1f}s")
        last_log = time.time()

log(f"copy phase done backed={len(backed)} read_failed={len(read_failed)} copy_failed={len(copy_failed)} elapsed={time.time()-hash_start:.1f}s")

# content duplicates among backed files
by_hash = {}
for a in backed:
    by_hash.setdefault(a["sha256"], []).append(a["rel"])
dup_content = [v for v in by_hash.values() if len(v) > 1]

# write CSV inventory
inv_csv = os.path.join(EVID, "legacy-library-inventory.csv")
with open(inv_csv, "w", newline="", encoding="utf-8-sig") as f:
    w = csv.DictWriter(f, fieldnames=CSV_FIELDS)
    w.writeheader()
    for a in sorted(actual, key=lambda x: x["rel"].lower()):
        w.writerow({
            "relative_path": a["rel"], "absolute_path": a["abs"], "size_bytes": a["size"],
            "sha256": a.get("sha256", ""), "extension": a["ext"], "indexed_in_old_db": "yes" if a["indexed"] else "no",
            "readable": "yes" if a.get("readable") else "no", "copy_status": a.get("copy_status", "not_processed"),
            "source_mtime_ns": a["mtime_ns"], "db_id": a.get("db_id") or "", "db_name": a.get("db_name") or "",
            "db_ext": a.get("db_ext") or "", "db_size_bytes": a.get("db_size_bytes") if a.get("db_size_bytes") is not None else ""
        })

missing_csv = os.path.join(EVID, "legacy-library-indexed-missing.csv")
with open(missing_csv, "w", newline="", encoding="utf-8-sig") as f:
    fields = ["id","path","dir","name","ext","size_bytes","modified_at","category","category_source","scanned_at","root","generation_id"]
    w = csv.DictWriter(f, fieldnames=fields)
    w.writeheader()
    for d in missing_indexed:
        w.writerow({k: d.get(k, "") for k in fields})

unindexed_csv = os.path.join(EVID, "legacy-library-unindexed-files.csv")
with open(unindexed_csv, "w", newline="", encoding="utf-8-sig") as f:
    fields = ["relative_path","size_bytes","sha256","extension","readable","copy_status"]
    w = csv.DictWriter(f, fieldnames=fields)
    w.writeheader()
    for a in sorted(unindexed, key=lambda x: x["rel"].lower()):
        w.writerow({"relative_path": a["rel"], "size_bytes": a["size"], "sha256": a.get("sha256", ""), "extension": a["ext"],
                    "readable": "yes" if a.get("readable") else "no", "copy_status": a.get("copy_status", "not_processed")})

# hashes of generated CSV
csv_hashes = {}
for p in (inv_csv, missing_csv, unindexed_csv):
    csv_hashes[os.path.basename(p)] = {"size": os.path.getsize(p), "sha256": sha256_file(p)}

manifest = {
    "version": 1,
    "kind": "stage-9.3.1-isolated-legacy-library-backup",
    "createdAt": datetime.datetime.now().isoformat(timespec="seconds"),
    "sourceRoot": SRC_ROOT,
    "backupRoot": BACKUP_ROOT,
    "databaseSnapshot": DB,
    "sourceReadOnly": True,
    "summary": {
        "dbIndexedTotal": len(db_records),
        "dbIndexedExisting": sum(1 for a in actual if a["indexed"]),
        "dbIndexedMissing": len(missing_indexed),
        "actualFilesTotal": len(actual),
        "actualBytesTotal": sum(a["size"] for a in actual),
        "backedUpFiles": len(backed),
        "backedUpBytes": sum(a["size"] for a in backed),
        "unindexedActualFiles": len(unindexed),
        "unindexedBackedUpFiles": sum(1 for a in unindexed if a.get("copy_status") == "backed_up"),
        "sourceReadFailed": len(read_failed),
        "copyFailed": len(copy_failed),
        "sourceChangedDuringBackup": len(source_changed),
        "symlinksOrNonRegular": len(symlinks),
        "walkErrors": len(walk_errors),
        "duplicateContentGroups": len(dup_content),
        "duplicateDbPaths": len(dup_db),
        "actualDirectories": dir_count
    },
    "classifications": {
        "fully_backed_up": {"count": len(backed), "bytes": sum(a["size"] for a in backed), "note": "源文件读取成功、复制成功、大小与 SHA-256 一致"},
        "source_missing": {"count": len(missing_indexed), "note": "旧数据库有索引但当前源目录不存在", "listCsv": "legacy-library-indexed-missing.csv"},
        "source_read_failed": {"count": len(read_failed), "items": read_failed},
        "copy_failed": {"count": len(copy_failed), "items": copy_failed},
        "unindexed_new_files": {"count": len(unindexed), "backedUp": sum(1 for a in unindexed if a.get("copy_status") == "backed_up"), "listCsv": "legacy-library-unindexed-files.csv"},
        "symlinks_or_non_regular": {"count": len(symlinks), "items": symlinks}
    },
    "unindexedFiles": [{"relative_path": a["rel"], "size_bytes": a["size"], "sha256": a.get("sha256", ""), "extension": a["ext"], "copy_status": a.get("copy_status")} for a in sorted(unindexed, key=lambda x: x["rel"].lower())],
    "readFailedFiles": read_failed,
    "copyFailedFiles": copy_failed,
    "sourceChangedFiles": source_changed,
    "walkErrors": walk_errors,
    "duplicateContentGroups": dup_content[:200],
    "duplicateDbPaths": dup_db[:50],
    "files": [{"relative_path": a["rel"], "size_bytes": a["size"], "sha256": a.get("sha256", ""), "extension": a["ext"], "indexed_in_old_db": a["indexed"], "readable": bool(a.get("readable")), "copy_status": a.get("copy_status")} for a in sorted(actual, key=lambda x: x["rel"].lower())],
    "csvFiles": csv_hashes,
    "elapsedSeconds": round(time.time() - t_start, 1)
}
manifest_path = os.path.join(EVID, "legacy-library-backup-manifest.json")
with open(manifest_path, "w", encoding="utf-8") as f:
    json.dump(manifest, f, ensure_ascii=False, indent=2)
log(f"done manifest={manifest_path} summary={json.dumps(manifest['summary'], ensure_ascii=False)}")