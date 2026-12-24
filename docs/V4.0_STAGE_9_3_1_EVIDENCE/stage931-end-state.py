import hashlib, json, os, subprocess, datetime

ROOT = r"D:\_ai_temp\kelde-931"
EVID = os.path.join(ROOT, "evidence")
BASE = json.load(open(os.path.join(EVID, "stage931-baseline.json"), encoding="utf-8"))

def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1024 * 1024), b""):
            h.update(b)
    return h.hexdigest()

def fstat(p, hashit=False):
    if not os.path.exists(p):
        return {"exists": False}
    st = os.stat(p)
    d = {"exists": True, "size": st.st_size, "mtime": datetime.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S"), "mtime_epoch": int(st.st_mtime)}
    if hashit and os.path.isfile(p): d["sha256"] = sha256(p)
    return d

P = {
    "prod_db": r"G:\lc\AI产出\冷却塔平台数据库\app.db",
    "prod_db_wal": r"G:\lc\AI产出\冷却塔平台数据库\app.db-wal",
    "prod_db_shm": r"G:\lc\AI产出\冷却塔平台数据库\app.db-shm",
    "bootstrap": r"C:\Users\admin\AppData\Roaming\KeldeCoolingPlatform\bootstrap-storage.json",
    "prod_log": r"G:\lc\AI产出\冷却塔平台数据\logs\app-2026-12-24.log",
    "appdata_bootstrap_log": r"C:\Users\admin\AppData\Roaming\KeldeCoolingPlatform\bootstrap-logs\app-2026-12-24.log",
    "old_client_exe": r"G:\lc\AI产出\冷却塔技术平台\客户端\LCTERA.exe",
    "old_client_asar": r"G:\lc\AI产出\冷却塔技术平台\客户端\resources\app.asar",
    "old_client_debug_log": r"G:\lc\AI产出\冷却塔技术平台\客户端\debug.log",
}
end = {}
for k, p in P.items():
    end[k] = fstat(p, hashit=True if k in ("prod_db","prod_db_wal","prod_db_shm","bootstrap","prod_log") else False)

# production backup dir listing with hashes for top-level files
bdir = r"G:\lc\AI产出\冷却塔平台备份"
backups = []
for n in sorted(os.listdir(bdir)):
    p = os.path.join(bdir, n)
    st = os.lstat(p)
    entry = {"name": n, "type": "dir" if os.path.isdir(p) else "file", "size": None if os.path.isdir(p) else st.st_size, "mtime": datetime.datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S")}
    if os.path.isfile(p) and (n.endswith(".db") or n.endswith(".json")):
        entry["sha256"] = sha256(p)
    backups.append(entry)
end["prod_backups"] = backups

# backup manifests for 12-23 and 09:30 (read-only hashes)
manifests = {}
for nm in ("files-20261223-091952", "files-20261224-093027"):
    p = os.path.join(bdir, nm, "manifest.json")
    st = fstat(p, hashit=True)
    if st.get("exists"):
        data = json.load(open(p, encoding="utf-8"))
        st["complete"] = data.get("complete") if "complete" in data else data.get("manifest", {}).get("complete")
        st["schemaVersion"] = data.get("database", {}).get("schemaVersion") if isinstance(data.get("database"), dict) else data.get("schemaVersion")
        if "manifest" in data and isinstance(data["manifest"], dict):
            st["manifestComplete"] = data["manifest"].get("complete")
        # print top-level keys for evidence
        st["topLevelKeys"] = list(data.keys())[:12]
    manifests[nm] = st
end["backupManifests"] = manifests

# prod data dir listing
ddir = r"G:\lc\AI产出\冷却塔平台数据"
data_entries = []
if os.path.isdir(ddir):
    for n in sorted(os.listdir(ddir)):
        data_entries.append(n)
end["prod_data_dir_entries"] = data_entries

# old library root (metadata only)
end["old_library_root"] = {"exists": os.path.isdir(r"G:\LC\AI产出\闭式冷却塔零件装配库")}
end["old_cad_dir"] = {"exists": os.path.isdir(r"G:\lc\AI产出\CAD图纸库")}
end["desktop_cad_dir"] = {"exists": os.path.isdir(r"C:\Users\admin\Desktop\CAD闭式冷却塔激光板件库")}

# processes matching LCTERA/electron
try:
    out = subprocess.run(["powershell", "-NoProfile", "-Command", "Get-Process | Where-Object { $_.ProcessName -match 'LCTERA|electron|Kelde' } | Select-Object -ExpandProperty ProcessName"], capture_output=True, text=True, timeout=20)
    procs = [x.strip() for x in out.stdout.splitlines() if x.strip()]
except Exception as ex:
    procs = [f"error:{ex}"]
end["related_processes"] = procs
end["capturedAt"] = datetime.datetime.now().isoformat(timespec="seconds")

# compare with baseline before/after
b = BASE["before"]
cmp = {
    "prod_db_unchanged_vs_baseline": end["prod_db"].get("sha256") == b["prod_db"]["sha256"] and end["prod_db"].get("size") == b["prod_db"]["size"],
    "prod_db_mtime_unchanged_vs_baseline": end["prod_db"].get("mtime") == b["prod_db"]["mtime"],
    "prod_db_wal_unchanged_vs_baseline": end["prod_db_wal"].get("sha256") == b["prod_db_wal"]["sha256"],
    "prod_db_shm_sha_unchanged_vs_baseline": end["prod_db_shm"].get("sha256") == b["prod_db_shm"]["sha256"],
    "prod_db_shm_mtime_changed_note": end["prod_db_shm"].get("mtime") != b["prod_db_shm"]["mtime"],
    "bootstrap_unchanged_vs_baseline": end["bootstrap"].get("sha256") == b["bootstrap"]["sha256"],
    "prod_log_unchanged_vs_baseline": end["prod_log"].get("sha256") == b["prod_log"]["sha256"],
    "old_client_exe_metadata_unchanged_vs_baseline": end["old_client_exe"].get("size") == b["old_client"]["LCTERA.exe"]["size"] and end["old_client_exe"].get("mtime") == b["old_client"]["LCTERA.exe"]["mtime"],
    "old_client_asar_metadata_unchanged_vs_baseline": end["old_client_asar"].get("size") == b["old_client"]["resources/app.asar"]["size"] and end["old_client_asar"].get("mtime") == b["old_client"]["resources/app.asar"]["mtime"],
    "old_client_debug_log_metadata_unchanged_vs_baseline": end["old_client_debug_log"].get("size") == b["old_client"]["debug.log"]["size"] and end["old_client_debug_log"].get("mtime") == b["old_client"]["debug.log"]["mtime"],
    "prod_backups_names_unchanged_vs_baseline": [x["name"] for x in end["prod_backups"]] == sorted([x["name"] for x in b["prod_backups"]]),
    "prod_data_dir_entries": data_entries,
}
end["comparisonWithBaseline"] = cmp
json.dump(end, open(os.path.join(EVID, "stage931-end-state.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print(json.dumps({"comparison": cmp, "prod_db": end["prod_db"], "shm": end["prod_db_shm"], "backups": backups, "manifests": manifests, "processes": procs}, ensure_ascii=False, indent=2))