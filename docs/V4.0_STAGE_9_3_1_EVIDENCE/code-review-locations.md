# 第 9.3.1 阶段源码审查位置与调用链

> 说明：本文件为代码审查记录，不等同于实机验证。旧客户端源码来自只读解压的旧 `app.asar`（`D:\_ai_temp\kelde-931\source-audit\oldclient-asar`，阶段收尾时临时解压目录已清理）；当前源码路径位于 `G:\lc\AI产出\冷却塔技术平台\cooling-platform\`。

## 1. 旧客户端（生产 09:30 事件对应版本，4.0.0）

旧 `out/main/index.js` SHA-256：`03433AB6F3FF4353C2842BBD4B595AA6353194C78574CB44C8C29890CACA6DBD`
旧 `out/renderer/assets/index-CUYV2eHD.js` SHA-256：`3438E72468F1EC5BB59AAC5BDEC1F2A454C51304C3B65C8B81DEC4A8030F94A5`

| 位置（旧 `out/main/index.js` 行号） | 函数/代码 | 行为与结论 |
|---|---|---|
| 43–56 | `BOOTSTRAP_FILE`、`appDataRoamingDir()`、`getBootstrapDir()` | 默认读取 `%APPDATA%\KeldeCoolingPlatform\bootstrap-storage.json`；旧客户端没有 `KELDE_BOOTSTRAP_DIR` 覆盖分支。正常启动即读取生产 bootstrap → 指向生产 `app.db` |
| 约 5842 | `requestSingleInstanceLock()` / `second-instance` | 单实例锁，二次启动唤起已有窗口；未见 updater/协议/自启动注册 |
| 1000 | `KEY_CAD_DIR = "cadLibraryDir"` | 设置键定义 |
| 1035 起 | `getSettings()` 缺省回退 `getDefaultCadDir()` | 未存 `cadLibraryDir` 时使用 bootstrap 默认 `G:\lc\AI产出\CAD图纸库`，启动只读不写库 |
| 1146–1154 | `updateSettings(patch)` | 仅当 `patch.cadLibraryDir !== undefined` 时校验绝对路径与目录可用性（`isDirUsable`）并 `setSetting(KEY_CAD_DIR, ...)`；旧 main 无其他写入 `KEY_CAD_DIR` 代码 |
| 2531、2558 | `settings:set` IPC schema、`pickCadDir` | 仅设置页路径可写入；设置窗口选择目录后保存 |
| 1265–1305 | `prepareBackupFiles()` | 备份 roots 仅包括 `projects-data`（`settings.rootDir`）、`cad-library`（`settings.cadLibraryDir`）、`inbox-files`（`userData/inbox-files`）；未读取 `libraryRoot/libraryRoots`，无 `library-storage` |
| 1310–1325 | `manifest.complete = warnings.length === 0` | 必需 root 缺失/读不到进入 warnings → complete=false；optional `inbox-files` 不存在不产生 warning |
| 1352 起 | `cleanupStaleBackupArtifacts()` | 启动清理遗留 staging/无主 files 目录 |
| 1565–1577 | `isCompleteBackup(file)` | 要求 DB 文件存在 + manifest version 2 + complete===true + database.file 匹配 |
| 1579–1610 | `pruneBackups(keep)` | 分为 complete/degraded；保留 `complete.slice(0,keep)` + `degraded.slice(0,1)` + restore safety；其余删除 DB 及配对 `files-*` 目录 |
| 1612–1623 | `ensureDailyBackup()` | 当天已有完整备份则跳过；否则执行 `backupNow()`（因此 09:30 发现 08:31 不完整后重新备份并触发轮换） |
| 5407–5442 | `KEY_BOUNDS`、`readBounds()`、`saveBounds()` | 启动读取 `windowBounds`；关窗时保存 `isMaximized()||isFullScreen()?getNormalBounds():getBounds()` 为 `{width,height,x,y}` |
| 5445–5520 | `createMainWindow()` 与 `close` 事件 | 窗口 bounds 由 `readBounds` 初始化；`close` 事件调用 `saveBounds(window)`；无独立 move/resize 写库事件 |

## 2. 当前源码

| 文件:行号 | 函数 | 行为与风险 |
|---|---|---|
| `src/features/settings/main/backupService.ts:22` | `BackupRootLabel` | 当前允许 4 类：`project-data` / `cad-library` / `inbox-files` / `library-storage`；仍无 `legacy-library` 类型 |
| `src/features/settings/main/backupService.ts:108–185` | `copyRoot()` | 非 optional root 路径不存在 → warning、返回 0 文件 rootInfo；optional 不存在只返回 rootInfo 不 warning；符号链接跳过并 warning；单文件复制失败 warning |
| `src/features/settings/main/backupService.ts:187–260` | `prepareBackupFiles()` | `rootDir=settings.rootDir`；`cadDir=legacyPaths.cadLibraryDir`；`inboxDir=userData/inbox-files`（optional）；`libraryStorageDir=getLibraryStorageDir()`（optional）；**未使用 `legacyPaths.libraryRoot`/`settings.libraryRoots`**；`complete = warnings.length === 0`；manifest 不保存 warnings 明细；`roots[].target` 记录 staging 路径而非最终目录 |
| `src/features/settings/main/backupService.ts:550–563` | `isCompleteBackup()` | 要求 DB 存在 + manifest v2 + complete===true + database.file 匹配 |
| `src/features/settings/main/backupService.ts:569–601` | `pruneBackups()` | 保留 complete 前 keep 个 + 最新 1 个 degraded；不完整新备份不会挤掉最后一个 complete，但旧 degraded 会被清理 |
| `src/features/settings/main/backupService.ts:604–615` | `ensureDailyBackup()` | 当天存在 complete 才跳过；否则重新备份 |
| `src/features/settings/main/settingsService.ts:64–75` | `getLegacyPathSettings()` | 返回 `libraryRoot`（含缺省 `getDefaultLibraryRoot()`）与 `cadLibraryDir`；当前 backupService 只用 `cadLibraryDir`，未消费 `libraryRoot` |
| `src/main/db/migrationCore.ts:71–82` | `pruneOldBackups()` | 仅匹配 `pre-migrate-v\d+-...\.db` 并 `rm` 该 DB 文件；未清理同名 `.tmp-shm/.tmp-wal` |
| `src/main/db/migrationCore.ts:84–115` | `backupBeforeMigrate()` | 先写 `tmp = pre-migrate-v{appliedMax}-{stamp}.db.tmp`；`validateBackup(tmp, appliedMax)` 后 `rename(tmp, finalFile)`；成功路径与 catch（只 `rm(tmp)`）均未清理 `${tmp}-shm/${tmp}-wal` |
| `src/main/db/migrate.ts:66–83` | `validateMigrationBackup()` | 用 `new Database(file, { readonly: true, fileMustExist: true })` 打开 `.db.tmp` 做 `integrity_check` 与版本检查；对 WAL 模式备份文件，readonly 打开会生成 `tmp-shm`/`tmp-wal`，关闭后不自动删除 |
| `src/main/index.ts:77–102` | `configureRuntimePaths()` | 设置 `TEMP/TMP=tempDir`、`user-data-dir=dataDir`、`userData=dataDir`、`sessionData=dataDir/session`、`temp=tempDir`、`logs=dataDir/logs`、`crashDumps=dataDir/crash-dumps` |
| `src/main/index.ts:106–108` | `KELDE_BOOTSTRAP_DIR` | 仅 `__KELDE_SMOKE__` 编译期成立时读取；正式构建被消除 |
| `src/main/storage/storageProfile.ts:82–95` | `appDataRoamingDir()`、`getBootstrapDir()` | 未传覆盖时固定使用 `process.env.APPDATA` 或 `~/AppData/Roaming/KeldeCoolingPlatform` |
| `src/main/utils/paths.ts:30–35` | `getLogDir()` | profile 未初始化时回退 `appDataRoamingDir()/KeldeCoolingPlatform/bootstrap-logs`；测试若未先初始化 profile/APPDATA 会写真实 AppData |

## 3. 第 9.3 阶段隔离脚本审查（来自会话轨迹与证据）

- 原 `stage-a.py` 将 bootstrap 字典中满足 `isinstance(v, str) and (':' in v or '\\' in v)` 的值视为路径，`createdAt="2026-12-24T01:30:00.000Z"` 因含冒号被纳入 `bootstrap_paths`；
- 原判定 `all_bootstrap_paths_under_root = all(str(v).lower().startswith(ROOT.lower()) for ...)`，`createdAt` 不以 `D:\_ai_temp\kelde-930` 开头 → 记录 `false`；同时 `startswith` 无路径分隔符边界、未处理 `..`、斜杠、大小写、symlink；
- 修正见 `stage931-path-audit.py`：路径字段字典按白名单分组、`abspath + realpath + normcase + os.path.commonpath` 判定。