import hashlib, json, os, sqlite3, time, datetime

ROOT = r"D:\_ai_temp\kelde-931"
SNAP = os.path.join(ROOT, "baseline", "prod-v41-snapshot.db")
PROD_DB = r"G:\lc\AI产出\冷却塔平台数据库\app.db"
PROD_DATA = r"G:\lc\AI产出\冷却塔平台数据"
PROD_BACKUP = r"G:\lc\AI产出\冷却塔平台备份"
BOOT = r"C:\Users\admin\AppData\Roaming\KeldeCoolingPlatform\bootstrap-storage.json"
OLD_LIB = r"G:\LC\AI产出\闭式冷却塔零件装配库"
CAD_LIB = r"G:\lc\AI产出\CAD图纸库"
CLIENT = r"G:\lc\AI产出\冷却塔技术平台\客户端"

def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1024 * 1024), b""):
            h.update(b)
    return h.hexdigest()

def info(p, do_hash=False):
    if not os.path.exists(p):
        return None
    st = os.stat(p)
    d = {"size": st.st_size, "mtime": datetime.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S"), "mtime_epoch": int(st.st_mtime)}
    if do_hash:
        d["sha256"] = sha256(p)
    return d

before = {
    "time": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    "prod_db": info(PROD_DB, True),
    "prod_db_wal": info(PROD_DB + "-wal", True),
    "prod_db_shm": info(PROD_DB + "-shm", True),
    "bootstrap": info(BOOT, True),
    "prod_log": info(os.path.join(PROD_DATA, "logs", "app-2026-12-24.log"), True),
    "old_library_exists": os.path.isdir(OLD_LIB),
    "old_cad_dir_exists": os.path.isdir(CAD_LIB),
    "old_client": {
        "LCTERA.exe": info(os.path.join(CLIENT, "LCTERA.exe"), False),
        "resources/app.asar": info(os.path.join(CLIENT, "resources", "app.asar"), False),
        "debug.log": info(os.path.join(CLIENT, "debug.log"), False),
    },
    "prod_backups": []
}
for e in sorted(os.scandir(PROD_BACKUP), key=lambda x: x.name):
    st = e.stat()
    before["prod_backups"].append({"name": e.name, "type": "dir" if e.is_dir() else "file", "size": None if e.is_dir() else st.st_size,
                                   "mtime": datetime.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S")})

# Read-only SQLite Online Backup API snapshot
if os.path.exists(SNAP):
    os.remove(SNAP)
src = sqlite3.connect("file:" + PROD_DB.replace("\\", "/") + "?mode=ro", uri=True, timeout=15)
dst = sqlite3.connect(SNAP)
t0 = time.time()
src.backup(dst)
backup_seconds = round(time.time() - t0, 3)
dst.close()
src.close()

con = sqlite3.connect("file:" + SNAP.replace("\\", "/") + "?mode=ro", uri=True)
cur = con.cursor()
integrity = [r[0] for r in cur.execute("PRAGMA integrity_check").fetchall()]
fk = len(cur.execute("PRAGMA foreign_key_check").fetchall())
maxv = cur.execute("SELECT MAX(version) FROM schema_migrations").fetchone()[0]
migcount = cur.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0]
tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall()]
counts = {}
for t in ("settings", "tower_configurations", "customer_orders", "projects", "library_files", "library_dirs", "library_scan_generations", "engineering_file_sets"):
    if t in tables:
        counts[t] = cur.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
settings = {r[0]: r[1] for r in cur.execute("SELECT key, value FROM settings ORDER BY key").fetchall()}
# Schema paths for path audit
path_columns = {}
for t in tables:
    cols = [r[1] for r in cur.execute(f'PRAGMA table_info("{t}")').fetchall()]
    hit = [c for c in cols if any(k in c.lower() for k in ("path", "dir", "root", "file"))]
    if hit:
        path_columns[t] = hit
con.close()

after = {
    "time": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    "prod_db": info(PROD_DB, True),
    "prod_db_wal": info(PROD_DB + "-wal", True),
    "prod_db_shm": info(PROD_DB + "-shm", True),
    "bootstrap": info(BOOT, True),
    "prod_log": info(os.path.join(PROD_DATA, "logs", "app-2026-12-24.log"), True),
}
res = {
    "before": before,
    "after": after,
    "snapshot": {"path": SNAP, "seconds": backup_seconds, "size": os.path.getsize(SNAP), "sha256": sha256(SNAP)},
    "snapshot_check": {
        "integrity_check": integrity, "fk_violations": fk, "schema_max": maxv, "migration_rows": migcount,
        "table_count": len(tables), "key_counts": counts, "settings": settings,
        "path_like_columns": path_columns
    }
}
out = os.path.join(ROOT, "evidence", "stage931-baseline.json")
json.dump(res, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print(json.dumps({"prod_db_before": before["prod_db"], "prod_db_after": after["prod_db"], "snapshot": res["snapshot"], "snapshot_check": res["snapshot_check"]}, ensure_ascii=False, indent=2))