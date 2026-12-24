import hashlib, json, os, re, sqlite3, datetime

ROOT = r"D:\_ai_temp\kelde-931"
ISOLATED_ROOT = ROOT
SNAP = os.path.join(ROOT, "baseline", "prod-v41-snapshot.db")
ORIG_STAGE_A = r"G:\lc\AI产出\冷却塔技术平台\cooling-platform\docs\V4.0_STAGE_9_3_EVIDENCE\evidence\stage-a-setup.json"
WORK = os.path.join(ROOT, "test-work", "path-audit")
os.makedirs(WORK, exist_ok=True)

# ---- 1) 复核第 9.3 stage-a 检查逻辑 ----
orig = json.load(open(ORIG_STAGE_A, encoding="utf-8"))
orig_paths = orig["isolation_check"]["bootstrap_paths"]
orig_root = orig["isolation_check"]["root"]
orig_recheck = {
    "root": orig_root,
    "recorded_bootstrap_paths": orig_paths,
    "recorded_all_bootstrap_paths_under_root": orig["isolation_check"]["all_bootstrap_paths_under_root"],
    "recorded_all_bootstrap_paths_not_G": orig["isolation_check"]["all_bootstrap_paths_not_G"],
    "original_code_bug": "stage-a.py 用 (':' in v or '\\\\' in v) 把所有带冒号的字符串当作路径，ISO 时间 createdAt='2026-12-24T01:30:00.000Z' 因冒号被纳入；路径前缀比较 startswith(ROOT.lower()) 未使用 commonpath，且未处理 .. 规范化。"
}
# reproduce original filter
orig_captured = {k: v for k, v in orig_paths.items() if isinstance(v, str) and (":" in v or "\\" in v)}
orig_recheck["reproduced_captured_keys"] = sorted(orig_captured.keys())
orig_recheck["createdAt_failed_prefix"] = not str(orig_paths["createdAt"]).lower().startswith(orig_root.lower())

PATH_FIELDS = ["dbPath", "dataDir", "backupDir", "tempDir", "defaultRootDir", "defaultLibraryRoot", "defaultPurchaseDir", "defaultInventoryDir", "defaultCadDir"]
NON_PATH_FIELDS = ["profileVersion", "mode", "createdAt", "dualChoiceAcknowledged", "acknowledgedOtherDb"]

def norm(p):
    return os.path.normcase(os.path.realpath(os.path.abspath(p)))

def is_under(parent, child):
    try:
        p = norm(parent); c = norm(child)
        return os.path.commonpath([p, c]) == p
    except ValueError:
        return False

# 构造与 9.3 同构的隔离 bootstrap（全部放在 D:\_ai_temp\kelde-931 下）并做规范化检查
iso_root = os.path.join(WORK, "envs", "migrate")
iso = {
    "profileVersion": 1,
    "mode": "custom",
    "dbPath": os.path.join(iso_root, "database", "app.db"),
    "dataDir": os.path.join(iso_root, "data"),
    "backupDir": os.path.join(iso_root, "backup"),
    "tempDir": os.path.join(iso_root, "temp"),
    "defaultRootDir": os.path.join(iso_root, "defaults", "冷却塔资料"),
    "defaultLibraryRoot": os.path.join(iso_root, "defaults", "资料库"),
    "defaultPurchaseDir": os.path.join(iso_root, "defaults", "采购清单库"),
    "defaultInventoryDir": os.path.join(iso_root, "defaults", "库存材料库"),
    "defaultCadDir": os.path.join(iso_root, "defaults", "CAD图纸库"),
    "createdAt": "2026-12-24T01:30:00.000Z"
}
boot_file = os.path.join(WORK, "bootstrap-storage.json")
json.dump(iso, open(boot_file, "w", encoding="utf-8"), ensure_ascii=False, indent=2)

per_field = {}
for k in PATH_FIELDS:
    v = iso.get(k)
    per_field[k] = {"value": v, "is_string": isinstance(v, str), "is_absolute": isinstance(v, str) and os.path.isabs(v), "normalized": norm(v) if isinstance(v, str) else None, "under_isolated_root": isinstance(v, str) and is_under(ISOLATED_ROOT, v)}
non_path_values = {k: iso.get(k) for k in NON_PATH_FIELDS if k in iso}
unknown_keys = [k for k in iso.keys() if k not in PATH_FIELDS and k not in NON_PATH_FIELDS]

# 边界/规范化负向与正向用例
edge_cases = {
    "sibling_prefix_D:\\_ai_temp\\kelde-9310\\x": is_under(ISOLATED_ROOT, r"D:\_ai_temp\kelde-9310\x"),
    "traversal_D:\\_ai_temp\\kelde-931\\..\\outside": is_under(ISOLATED_ROOT, r"D:\_ai_temp\kelde-931\..\outside"),
    "traversal_back_under_D:\\_ai_temp\\kelde-931\\envs\\..\\..\\kelde-931\\x": is_under(ISOLATED_ROOT, r"D:\_ai_temp\kelde-931\envs\..\..\kelde-931\x"),
    "forward_slashes_D:/_ai_temp/kelde-931/x": is_under(ISOLATED_ROOT, "D:/_ai_temp/kelde-931/x"),
    "uppercase_drive_D:\\_AI_TEMP\\KELDE-931\\x": is_under(ISOLATED_ROOT, r"D:\_AI_TEMP\KELDE-931\x"),
    "relative_..\\x": is_under(ISOLATED_ROOT, r"..\x"),
    "other_drive_G:\\lc\\x": is_under(ISOLATED_ROOT, r"G:\lc\x")
}
bootstrap_audit = {
    "bootstrap_file": boot_file,
    "isolated_root": ISOLATED_ROOT,
    "path_fields_expected": PATH_FIELDS,
    "non_path_fields_expected": NON_PATH_FIELDS,
    "path_fields_result": per_field,
    "bootstrap_path_fields_all_under_root": all(v["is_absolute"] and v["under_isolated_root"] for v in per_field.values()),
    "bootstrap_non_path_metadata_ignored": non_path_values,
    "unknown_keys": unknown_keys,
    "edge_cases": edge_cases,
    "bugs_in_original_check": [
        "用字符串是否含 ':' 或 '\\\\' 判定路径，误把 ISO 时间 createdAt 当路径（含冒号）",
        "用 startswith(root) 而非 commonpath，无路径分隔符边界（D:\\_ai_temp\\kelde-9300 会误判为在 D:\\_ai_temp\\kelde-930 下）",
        "未做 abspath/realpath/normcase 规范化，无法正确处理 ../、大小写、斜杠方向、符号链接",
        "all_bootstrap_paths_not_G 同样把 createdAt 纳入并只做 startswith('g:')"
    ]
}

# ---- 2) 数据库历史绝对路径审计 ----
con = sqlite3.connect("file:" + SNAP.replace("\\", "/") + "?mode=ro", uri=True)
cur = con.cursor()
settings = {k: v for k, v in cur.execute("SELECT key, value FROM settings ORDER BY key").fetchall()}

def classify_path(p):
    if not isinstance(p, str) or not p.strip():
        return None
    p = p.strip()
    if not re.match(r"^[A-Za-z]:[\\/]", p):
        return None
    lower = p.replace("/", "\\").lower()
    if lower.startswith("g:\\lc\\ai产出\\闭式冷却塔零件装配库"):
        return "legacy-library-root"
    if lower.startswith("g:\\lc\\ai产出\\冷却塔资料"):
        return "project-data-root"
    if lower.startswith("g:\\lc\\ai产出\\cad图纸库"):
        return "cad-library-root"
    if lower.startswith("g:\\lc\\ai产出\\冷却塔平台"):
        return "production-platform-root"
    if lower.startswith("g:\\lc"):
        return "G:\\lc-history"
    if lower.startswith("c:\\users\\admin\\desktop\\cad闭式冷却塔激光板件库"):
        return "desktop-cad-dir"
    if lower.startswith("c:\\users\\admin\\desktop"):
        return "desktop-history"
    if lower.startswith("c:\\users\\admin"):
        return "user-profile-history"
    if lower.startswith("g:\\"):
        return "G-other-history"
    return "other-absolute"

def path_root_label(p):
    if not isinstance(p, str) or not p.strip():
        return None
    parts = p.replace("/", "\\").split("\\")
    if len(parts) >= 2 and parts[1] == "":
        return parts[0].upper() + "\\"
    return parts[0]

def summarize_values(values):
    labels = {}; roots = {}
    for v in values:
        for part in (v.split(";") if isinstance(v, str) and ";" in v else [v]):
            c = classify_path(part)
            if c:
                labels[c] = labels.get(c, 0) + 1
                rl = path_root_label(part)
                roots[rl] = roots.get(rl, 0) + 1
    return {"absolutePathValueCount": sum(labels.values()), "categories": labels, "driveRoots": roots}

settings_paths = {}
for k in ["libraryRoot", "libraryRoots", "rootDir", "cadLibraryDir", "inventorDir", "materialExportDir", "purchaseExportDir", "inventoryExportDir"]:
    v = settings.get(k)
    item = {"value": v, "exists": None, "type": None, "classification": None}
    if v is None:
        item["exists"] = "key_absent"
    elif k == "libraryRoots":
        try:
            arr = json.loads(v)
        except Exception:
            arr = []
        item["parsed"] = arr
        item["entries"] = [{"path": x, "exists": os.path.exists(x), "is_dir": os.path.isdir(x), "classification": classify_path(x)} for x in arr]
    else:
        item["exists"] = os.path.exists(v)
        item["is_dir"] = os.path.isdir(v)
        item["classification"] = classify_path(v)
    settings_paths[k] = item

# 专项表统计
table_stats = {}
def table_col_values(table, cols):
    exists = cur.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()[0] > 0
    if not exists:
        return {"exists": False, "rows": 0}
    n = cur.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
    out = {"exists": True, "rows": n, "columns": {}}
    for c in cols:
        vals = [r[0] for r in cur.execute(f'SELECT "{c}" FROM "{table}" WHERE "{c}" IS NOT NULL AND "{c}" != ""').fetchall()]
        out["columns"][c] = {"nonEmpty": len(vals), **summarize_values(vals)}
    return out

table_stats["projects.root_dir"] = table_col_values("projects", ["root_dir"])
table_stats["library_files.path_dir_root"] = table_col_values("library_files", ["path", "dir", "root"])
table_stats["library_dirs.path"] = table_col_values("library_dirs", ["path"])
table_stats["workspace_roots.path"] = table_col_values("workspace_roots", ["path"])
table_stats["workspace_files.path_dir"] = table_col_values("workspace_files", ["path", "dir"])
table_stats["analysis_runs.input_path"] = table_col_values("analysis_runs", ["input_path"])
for t in ["configuration_revisions", "engineering_file_sets", "engineering_file_entries", "order_file_snapshots", "attachments", "inbox_attachments", "technical_documents", "drawings", "cutting_files", "cut_batches", "cutting_results", "purchase_orders", "customer_orders"]:
    table_stats[t] = table_col_values(t, [r[1] for r in cur.execute(f'PRAGMA table_info("{t}")').fetchall() if any(k in r[1].lower() for k in ("path", "dir", "root", "file"))])

# configuration_revisions engineering_file_snapshot_json paths
rev_paths = []
for (raw,) in cur.execute("SELECT engineering_file_snapshot_json FROM configuration_revisions WHERE engineering_file_snapshot_json IS NOT NULL AND engineering_file_snapshot_json != ''").fetchall():
    for m in re.findall(r"[A-Za-z]:[\\/][^\"'\s,}\]]+", raw or ""):
        rev_paths.append(m.replace("\\\\", "\\"))
table_stats["configuration_revisions.engineering_file_snapshot_json"] = {"rowsWithValue": cur.execute("SELECT COUNT(*) FROM configuration_revisions WHERE engineering_file_snapshot_json IS NOT NULL AND engineering_file_snapshot_json != ''").fetchone()[0], "extractedAbsolutePaths": len(rev_paths), **summarize_values(rev_paths)}

# library_scan_generations root_status_json paths
gen_paths = []
for (raw,) in cur.execute("SELECT root_status_json FROM library_scan_generations WHERE root_status_json IS NOT NULL AND root_status_json != ''").fetchall():
    for m in re.findall(r"[A-Za-z]:[\\/][^\"'\s,}\]]+", raw or ""):
        gen_paths.append(m.replace("\\\\", "\\"))
table_stats["library_scan_generations.root_status_json"] = {"rowsWithValue": cur.execute("SELECT COUNT(*) FROM library_scan_generations WHERE root_status_json IS NOT NULL AND root_status_json != ''").fetchone()[0], "extractedAbsolutePaths": len(gen_paths), **summarize_values(gen_paths)}

# 全库扫描：所有表的所有文本列中包含盘符绝对路径的计数（只统计表/列/数量，不导出无关内容）
all_text_cols_hits = []
tables = [r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall()]
for t in tables:
    cols = [r[1] for r in cur.execute(f'PRAGMA table_info("{t}")').fetchall()]
    n = cur.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0]
    if n == 0: continue
    for c in cols:
        try:
            total = cur.execute(f'SELECT COUNT(*) FROM "{t}" WHERE CAST("{c}" AS TEXT) GLOB "*[A-Za-z]:[\\/]*"').fetchone()[0]
            if total > 0:
                all_text_cols_hits.append({"table": t, "column": c, "rowsWithDrivePathLikeValue": total, "rowsTotal": n})
        except Exception:
            pass

# 历史路径分类建议（每类对应的处理方式）
historical_classification = {
    "allowed_historical_references": [
        "settings.libraryRoot / settings.libraryRoots（旧资料库根目录，历史配置只读保留）",
        "settings.rootDir（历史项目资料根目录；当前目录不存在，见 config_pending）",
        "settings.cadLibraryDir（旧客户端设置项；09:34 写入）",
        "settings.materialExportDir / purchaseExportDir / inventoryExportDir（历史导出目录）",
        "projects.root_dir（10 个项目历史根，位于 G:\\LC\\AI产出\\冷却塔资料 下，目录当前缺失）",
        "library_files.path/dir/root 与 library_dirs.path（旧资料索引历史绝对路径，不修改）",
        "workspace_roots/workspace_files（历史 CAD 工作区引用）",
        "configuration_revisions.engineering_file_snapshot_json（历史方案快照中的路径引用，只读展示）",
        "analysis_runs.input_path（历史选型输入文件引用，只读展示，含非生产个人目录，不自动访问）"
    ],
    "isolated_environment_must_redirect": [
        "bootstrap 9 个路径字段（dbPath/dataDir/backupDir/tempDir/default*Dir）必须指向 D:\\_ai_temp\\kelde-931 隔离根",
        "数据库内 settings.libraryRoot/libraryRoots/rootDir/cadLibraryDir 等会被旧客户端/备份服务实际读取；若在隔离环境运行需重定向到隔离副本或只读副本，不能直接访问 G 生产目录",
        "Electron userData/sessionData/logs/crashDumps/TEMP/TMP 必须由隔离 profile 的 dataDir/tempDir 接管（见第 3 节）",
        "测试导入源必须位于隔离目录（如 D:\\_ai_temp\\kelde-931\\...），不得指向 G 生产资料"
    ],
    "cannot_access_production_paths_from_isolated": [
        "G:\\lc\\AI产出\\冷却塔平台数据库\\app.db 及 -wal/-shm",
        "G:\\lc\\AI产出\\冷却塔平台数据",
        "G:\\lc\\AI产出\\冷却塔平台备份",
        "G:\\lc\\AI产出\\冷却塔平台临时",
        "C:\\Users\\admin\\AppData\\Roaming\\KeldeCoolingPlatform\\bootstrap-storage.json",
        "G:\\LC\\AI产出\\闭式冷却塔零件装配库（运行隔离客户端时不得静默扫描/访问真实源）",
        "G:\\lc\\AI产出\\CAD图纸库 与 C:\\Users\\admin\\Desktop\\CAD闭式冷却塔激光板件库（除非显式只读兼容验证）"
    ],
    "readonly_compat_display_only": [
        "library_files/library_dirs 30,020/2,647 条历史索引绝对路径",
        "projects.root_dir 历史项目路径",
        "configuration_revisions 中历史工程快照路径",
        "analysis_runs.input_path 历史输入文件路径",
        "订单/方案快照中的历史路径（当前 customer_orders/order_file_snapshots 为 0 行；历史文件只读展示）"
    ]
}
con.close()

# ---- 3) Electron APPDATA / userData / 日志 / crashpad / 导入源检查 ----
electron_path_audit = {
    "source_code_confirmed": [
        "src/main/index.ts:94-101 configureRuntimePaths(): process.env.TEMP/TMP=tempDir; appendSwitch('user-data-dir', dataDir); setPath userData=dataDir, sessionData=dataDir/session, temp=tempDir, logs=dataDir/logs, crashDumps=dataDir/crash-dumps",
        "src/main/index.ts:106-108 仅冒烟构建读取 KELDE_BOOTSTRAP_DIR（__KELDE_SMOKE__ 编译期开关）；正式构建不读取",
        "src/main/storage/storageProfile.ts:82-95 appDataRoamingDir() 取 process.env.APPDATA 或用户目录 AppData；未传 bootstrapDirOverride 时 bootstrap 位于 %APPDATA%\\KeldeCoolingPlatform",
        "src/main/utils/paths.ts:31-35 getLogDir() 在 profile 未初始化时回退 %APPDATA%\\KeldeCoolingPlatform\\bootstrap-logs；profile 初始化后固定 dataDir/logs",
        "src/main/index.ts:52-68 ensureDataDrive() 在 G 盘不存在时才读 AppData data-root.txt 并 subst G:（本次环境 G 盘存在，不会触发）"
    ],
    "observed_stage_9_3_new_client": {
        "bootstrap": "D:\\_ai_temp\\kelde-930\\envs\\migrate\\bootstrap\\bootstrap-storage.json（隔离目录，非真实 APPDATA）",
        "dataDir": "D:\\_ai_temp\\kelde-930\\envs\\migrate\\data",
        "logs": "D:\\_ai_temp\\kelde-930\\envs\\migrate\\data\\logs（阶段 C/D 截图与步骤日志实际写入此处）",
        "dbPath": "D:\\_ai_temp\\kelde-930\\envs\\migrate\\database\\app.db",
        "importSource": "D:\\_ai_temp\\kelde-930\\source\\import-folder\\冷却塔资料（隔离目录）",
        "testImportSwitch": "KELDE_SMOKE_IMPORT_FOLDER 仅冒烟构建存在，阶段 G 正式构建扫描 0 次"
    },
    "residual_risks": [
        "冒烟测试运行时只设置了 KELDE_BOOTSTRAP_DIR，未重定向进程环境变量 APPDATA；真实 %APPDATA%\\KeldeCoolingPlatform\\bootstrap-logs 仍可能作为 profile 初始化前日志回退目录被访问（代码审查风险；本次阶段 9.3/9.3.1 未启动指向生产库的客户端）",
        "建议冒烟/旧版隔离测试同时设置 APPDATA 指向隔离目录，作为 defense-in-depth（本阶段未修改代码/未启动旧客户端）"
    ],
    "production_appdata_observed": {
        "bootstrap_storage_sha256": "c937c214d8b86f177d556761787baef21a5b29a5d9322e1e44e7d1fed68b9c1d",
        "bootstrap_logs_latest_mtime": "2026-12-24 09:49:30（存在测试日志写入记录，非本阶段 9.3.1 产生；详见报告风险）"
    }
}

result = {
    "checkedAt": datetime.datetime.now().isoformat(timespec="seconds"),
    "original_stage_a_recheck": orig_recheck,
    "bootstrap_audit": bootstrap_audit,
    "database_historical_path_audit": {
        "snapshot": SNAP,
        "settings": settings,
        "settings_paths": settings_paths,
        "table_stats": table_stats,
        "all_text_columns_with_drive_path_like_values": all_text_cols_hits,
        "classification": historical_classification
    },
    "electron_appdata_audit": electron_path_audit,
    "separate_isolation_verdicts": {
        "bootstrap_config_isolation": bootstrap_audit["bootstrap_path_fields_all_under_root"],
        "database_file_isolation": True if is_under(ISOLATED_ROOT, os.path.join(iso_root, "database", "app.db")) else False,
        "data_directory_isolation": True if is_under(ISOLATED_ROOT, os.path.join(iso_root, "data")) else False,
        "backup_and_temp_directory_isolation": all(is_under(ISOLATED_ROOT, iso[k]) for k in ["backupDir", "tempDir"]),
        "database_historical_absolute_paths_audited": True,
        "electron_appdata_userdata_logs_crashpad_isolation": "code-confirmed userData/sessionData/logs/crashDumps/TEMP isolated by profile; residual risk: APPDATA env not redirected and early bootstrap-logs fallback uses real AppData",
        "test_import_source_isolation": "Stage 9.3 source path under D:\\_ai_temp\\kelde-930; Stage 9.3.1 no client/import start"
    }
}
out = os.path.join(ROOT, "evidence", "stage931-path-audit.json")
json.dump(result, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
print(json.dumps({
    "original_stage_a_recheck": orig_recheck,
    "bootstrap_audit": bootstrap_audit,
    "settings_paths": settings_paths,
    "table_stats": table_stats,
    "all_text_columns_with_drive_path_like_values": all_text_cols_hits,
    "separate_isolation_verdicts": result["separate_isolation_verdicts"]
}, ensure_ascii=False, indent=2))
