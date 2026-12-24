import csv, datetime, hashlib, json, os, shutil, sqlite3, sys, time

ROOT = r"D:\_ai_temp\kelde-931"
EVID = os.path.join(ROOT, "evidence")
MANIFEST = os.path.join(EVID, "legacy-library-backup-manifest.json")
BACKUP_ROOT = os.path.join(ROOT, "backup", "legacy-library")
RESTORE_ROOT = os.path.join(ROOT, "restore-test", "legacy-library")
RESTORE_DB = os.path.join(ROOT, "restore-test", "database", "app.db")
SNAP = os.path.join(ROOT, "baseline", "prod-v41-snapshot.db")
PROGRESS = os.path.join(ROOT, "test-work", "legacy-restore-progress.log")
os.makedirs(os.path.dirname(PROGRESS), exist_ok=True)
if os.path.exists(PROGRESS): os.remove(PROGRESS)

def log(m):
    line = f"{datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')} {m}"
    print(line, flush=True)
    with open(PROGRESS, "a", encoding="utf-8") as f: f.write(line + "\n")

def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1024 * 1024), b""):
            h.update(b)
    return h.hexdigest()

t0 = time.time()
manifest = json.load(open(MANIFEST, encoding="utf-8"))
files = manifest["files"]
shutil.rmtree(RESTORE_ROOT, ignore_errors=True)
os.makedirs(RESTORE_ROOT, exist_ok=True)
os.makedirs(os.path.dirname(RESTORE_DB), exist_ok=True)
log(f"start restore files={len(files)} expectedBytes={manifest['summary']['backedUpBytes']}")

restored = 0; restored_bytes = 0; mismatches = []; missing = []; extra = []
last_log = time.time()
for i, entry in enumerate(sorted(files, key=lambda x: x["relative_path"].lower()), 1):
    if entry.get("copy_status") != "backed_up":
        continue
    rel = entry["relative_path"]
    src = os.path.join(BACKUP_ROOT, *rel.split("/"))
    dst = os.path.join(RESTORE_ROOT, *rel.split("/"))
    try:
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(src, dst)
        size = os.path.getsize(dst); digest = sha256(dst)
        if size != entry["size_bytes"] or digest != entry["sha256"]:
            mismatches.append({"relative_path": rel, "expected_size": entry["size_bytes"], "actual_size": size, "expected_sha256": entry["sha256"], "actual_sha256": digest})
        else:
            restored += 1; restored_bytes += size
    except Exception as ex:
        missing.append({"relative_path": rel, "error": str(ex)})
    if i % 500 == 0 or time.time() - last_log > 10:
        log(f"progress {i}/{len(files)} restored_ok={restored} mismatches={len(mismatches)} errors={len(missing)} elapsed={time.time()-t0:.1f}s")
        last_log = time.time()

# extra files in restore root
expected_paths = set(f["relative_path"].replace("\\", "/") for f in files if f.get("copy_status") == "backed_up")
for base, dirs, fs in os.walk(RESTORE_ROOT):
    for fn in fs:
        rel = os.path.relpath(os.path.join(base, fn), RESTORE_ROOT).replace("\\", "/")
        if rel not in expected_paths:
            extra.append(rel)

# restore v41 database copy and inspect libraryRoot references
shutil.copy2(SNAP, RESTORE_DB)
db_sha = sha256(RESTORE_DB); snap_sha = sha256(SNAP)
con = sqlite3.connect("file:" + RESTORE_DB.replace("\\", "/") + "?mode=ro", uri=True)
cur = con.cursor()
integrity = [r[0] for r in cur.execute("PRAGMA integrity_check").fetchall()]
schema_max = cur.execute("SELECT MAX(version) FROM schema_migrations").fetchone()[0]
settings = {r[0]: r[1] for r in cur.execute("SELECT key, value FROM settings ORDER BY key").fetchall()}
library_refs = {
    "settings.libraryRoot": settings.get("libraryRoot"),
    "settings.libraryRoots": settings.get("libraryRoots"),
    "settings.rootDir": settings.get("rootDir"),
    "settings.cadLibraryDir": settings.get("cadLibraryDir"),
    "library_files_count": cur.execute("SELECT COUNT(*) FROM library_files").fetchone()[0],
    "library_dirs_count": cur.execute("SELECT COUNT(*) FROM library_dirs").fetchone()[0],
    "library_files_root_distinct": [r[0] for r in cur.execute("SELECT DISTINCT root FROM library_files").fetchall()],
    "library_files_path_prefix_G": cur.execute("SELECT COUNT(*) FROM library_files WHERE path LIKE 'G:%'").fetchone()[0],
    "library_files_path_resolved_under_restore": cur.execute("SELECT COUNT(*) FROM library_files WHERE path LIKE ?", (RESTORE_ROOT + "%",)).fetchone()[0],
}
con.close()

result = {
    "startedAt": datetime.datetime.now().isoformat(timespec="seconds"),
    "restoreRoot": RESTORE_ROOT,
    "sourceBackupRoot": BACKUP_ROOT,
    "manifestSummary": manifest["summary"],
    "verification": {
        "expectedBackedUpFiles": manifest["summary"]["backedUpFiles"],
        "restoredVerifiedFiles": restored,
        "restoredVerifiedBytes": restored_bytes,
        "mismatches": mismatches,
        "missingOrCopyErrors": missing,
        "extraFiles": extra,
        "allFilesMatchManifestSha256AndSize": (restored == manifest["summary"]["backedUpFiles"] and restored_bytes == manifest["summary"]["backedUpBytes"] and not mismatches and not missing and not extra),
        "elapsedSeconds": round(time.time() - t0, 1)
    },
    "restoredDatabase": {
        "path": RESTORE_DB,
        "snapshotSha256": snap_sha,
        "restoredSha256": db_sha,
        "identicalToSnapshot": db_sha == snap_sha,
        "integrity_check": integrity,
        "schemaMax": schema_max,
        "libraryPathReferences": library_refs,
        "isolationNote": "恢复后的 v41 数据库中 settings.libraryRoot/libraryRoots 与 library_files 绝对路径仍指向生产旧资料路径 G:\\LC\\AI产出\\闭式冷却塔零件装配库；本阶段未启动旧客户端/新版客户端读取真实 G 盘旧资料，也未修改生产设置。若需客户端级路径隔离验证，须先具备显式路径重定向/隔离挂载方案。"
    }
}
out = os.path.join(EVID, "stage931-restore-verification.json")
json.dump(result, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
log(f"done restored={restored} bytes={restored_bytes} mismatches={len(mismatches)} missing={len(missing)} extra={len(extra)} all_ok={result['verification']['allFilesMatchManifestSha256AndSize']} db_identical={db_sha==snap_sha}")