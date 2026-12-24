# KELDE V4.0 第 9.3 阶段审核索引：哈希对比、备份清单与证据索引

- 对应报告：`V4.0_STAGE_9_3_REPORT.md`（同包根目录）
- 整理日期：2026-12-24
- 说明：本索引只汇总、指引已有证据，不修改报告结论；所有原始数据均来自同包 `evidence/` 下的文件。

---

## 一、哈希对比表

### 1.1 数据库与备份

| 对象 | 大小（字节） | SHA-256 | 时间/备注 |
|---|---|---|---|
| 阶段 A 一致性副本 `prod-online-v41.db`（Online Backup API 只读生成） | 48,017,408 | `89db7e730d8e68e8fb550b20e9e7c4565b997850e5a869f906912499154cd440` | 阶段 A 基线；schema 41、88 表、integrity ok |
| **生产主库阶段 A 基线** `G:\lc\AI产出\冷却塔平台数据库\app.db` | 48,017,408 | `E0B0A69A63A1B7AB9318D777611CF8ED10F3B0B5EFAF9C11E131288613646533` | mtime 2026-12-24 08:36:56 |
| **生产主库本阶段最终核查**（2026-12-24 09:50:06） | 48,017,408 | `7572130479027C1D5DB47161E7A4B86AE07D5C757C6188230A5D412ADBAEDD69` | mtime 2026-12-24 09:34:25；发生变化的说明见下 |
| 生产 `app.db-wal` | 0 | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` | 空文件，内容未变化 |
| 生产 bootstrap `C:\Users\admin\AppData\Roaming\KeldeCoolingPlatform\bootstrap-storage.json` | 592 | `c937c214d8b86f177d556761787baef21a5b29a5d9322e1e44e7d1fed68b9c1d` | mtime 2026-12-23 21:20:05，本阶段未修改 |
| 阶段 C 迁移前自动备份 `pre-migrate-v41-20261224-092844.db` | 48,017,408 | `3404269c2ded98f218a8c2df5dfd69014ec7dce7aad63d3e903ede63ecd7d84f` | 独立打开校验：schema 41、integrity ok、88 表、30,020/2,647/1 |
| 阶段 C 迁移后隔离库快照（Stage C 结束时；后续 D 阶段导入后已变化，最终随临时目录清理） | 48,017,408 | `036188d22aae48668cabb097bcd89d82eaa9b06eddde53940ab39ef62227978c` | schema 45、101 表、45 条迁移 |
| 阶段 F 恢复所用生产备份 `app-20261224-093027.db` | 48,017,408 | `3404269c2ded98f218a8c2df5dfd69014ec7dce7aad63d3e903ede63ecd7d84f` | 与备份 manifest 中 `database.sha256`/`sizeBytes` 一致；schema 41、integrity ok |
| 备份清单 `files-20261224-093027/manifest.json` | 2,708 | `EC4B09B0C9A6E115DE111B56BA4EBA6746E538BE841C62E6F7D96635F222E255` | 副本见 `evidence/backup-manifest-files-20261224-093027.json` |

### 1.2 生产主库哈希变化说明（审核重点）

生产日志（`G:\lc\AI产出\冷却塔平台数据\logs\app-2026-12-24.log`）记录了一次旧版 schema 41 客户端会话：

- `2026-12-24 09:30:27`：应用启动，数据库已就绪：`G:\lc\AI产出\冷却塔平台数据库\app.db`
- `2026-12-24 09:30:28`：备份完成 `app-20261224-093027.db`（schema 41），旧备份 `app-20261224-083148.db` 被清理
- `2026-12-24 09:34:25`：`关窗：渲染层已落库`

该会话不是本阶段测试命令启动（阶段 A–F 全部测试启动使用隔离 bootstrap 或隔离 `APPDATA`）。其造成的生产主库变化，经逐表逐记录核对（证据 `evidence/stage-f-prod-change-after-093027.json`）：

- 88 张表、基线 33,302 行中，仅 `settings` 表发生变化：修改 1 行、新增 1 行；
  - 修改 `settings.key='windowBounds'`：`{"width":1474,"height":820,"x":92,"y":387}` → `{"width":1505,"height":983,"x":162,"y":239}`
  - 新增 `settings.key='cadLibraryDir'`：`C:\Users\admin\Desktop\CAD闭式冷却塔激光板件库`
- 其余业务表（`tower_configurations`、`library_files`、`library_dirs`、`library_scan_generations`、`customer_orders`、`projects` 等）无记录级变化；schema 仍为 v41；`PRAGMA integrity_check = ok`。
- 因此，验收项“真实生产数据库未发生任何写入”**不能判定为满足**；详见报告〇.2 与第 1.3 节。本阶段未自行回退生产设置。

### 1.3 版本/记录/表统计对照

| 项目 | v41 基线 | v45 迁移后 |
|---|---|---|
| schema 版本 / `schema_migrations` 行数 | 41 / 41 | 45 / 45 |
| 业务表数量 | 88 | 101 |
| 索引（非自动 / 全部） | 138 / 213 | 157 / 239 |
| `library_files` → `legacy_library_files` | 30,020 | 30,020（内容哈希 `abdc4fc8…` 相同） |
| `library_dirs` → `legacy_library_dirs` | 2,647 | 2,647（内容哈希 `bfb32cd6…` 相同） |
| `library_scan_generations` → `legacy_library_scan_generations` | 1 | 1（内容哈希 `3876f10b…` 相同） |
| `settings` / `tower_configurations` | 9 / 18 | 9 / 18（迁移后未变） |

### 1.4 构建隔离相关哈希（阶段 G 临时正式构建）

| 文件 | 大小（字节） | SHA-256 |
|---|---|---|
| `out/main/index.js` | 411,986 | `087e473ee46964590c06148229391b06b4125e736741c4a706695c21461fa26f` |
| `out/preload/index.js` | 12,295 | `2441f89aafc347c83a187f04285b19e67759db54ec692215884548ebd1cd5840` |
| `out/vendor/exceljs.cjs` | 2,436,784 | `8c75f1a55308b2bc7f2b8b65b86289958bdb99601ba99c804079df3244efcc4b` |

> 阶段 G 验证后已恢复原有 `out/` 目录；上表哈希对应检查时的临时正式构建，完整文件清单见 `evidence/stage-g-evidence.json`。

---

## 二、生产备份清单（`files-20261224-093027/manifest.json`）

- manifest 版本：v2
- 创建时间（UTC）：`2026-12-24T01:30:28.283Z`（本地 09:30:28）
- 数据库：`app-20261224-093027.db`，48,017,408 字节，SHA-256 `3404269c2ded98f218a8c2df5dfd69014ec7dce7aad63d3e903ede63ecd7d84f`，schema 41
- **`complete: false`**（备份存在失败项；`project-data` 源目录 `G:\lc\AI产出\冷却塔资料` 不存在，`inbox-files`/`attachments` 亦不存在；仅 `cad-library` 备份成功）
- roots：
  - `project-data`：来源 `G:\lc\AI产出\冷却塔资料`，0 个文件，0 字节
  - `cad-library`：来源 `G:\lc\AI产出\CAD图纸库`，7 个文件，1,891,024 字节
  - `inbox-files`：来源 `G:\lc\AI产出\冷却塔平台数据\inbox-files`，0 个文件，0 字节
- 文件清单（7 个，全部在阶段 F 按 SHA-256/大小校验通过并恢复到隔离目录）：

| # | 相对路径 | 大小（字节） | SHA-256 |
|---|---|---|---|
| 1 | `cad-library/100T横流塔CAD总图.dwg` | 267,145 | `9523c2bc34a957901643ec82621a7485c74dbc5efbd3b609d29e1a3efb43a3ba` |
| 2 | `cad-library/300T排-2026-9-7.dwg` | 299,513 | `2fd46907ea0de513825a41ce191605ce2da0531b04a5f06c9ad72a21ea523c46` |
| 3 | `cad-library/400T排板图2026-9-7 (2).dwg` | 253,252 | `63d7d9cc6312e81dea70fbd5a0ae4670c4b77e48b6c62bca29928dffaa429ccd` |
| 4 | `cad-library/400T排板图2026-9-7.dwg` | 244,005 | `97abb1fc5a3c2361e759c7c0058b429930d6b873f7fc4febd5bff046eb849840` |
| 5 | `cad-library/500T排2026-9-7.dwg` | 348,906 | `6adb4822ec8cb78374130d2b6d6c80c4d8006aff7d4053c184c8a8f918d10e20` |
| 6 | `cad-library/500T排2026-9-7（冷却器600T）.dwg` | 361,109 | `35e921a8c768893c2dc0a5a850c0102efa58ec9f441815f0682ea82160d47bf8` |
| 7 | `cad-library/50T逆流激光排版图-2026-9-9.dwg` | 117,094 | `60512492c3015bdc79651b49deafa52c44f0c83cb0ef607bfa588d406472027a` |

原始 manifest 副本：`evidence/backup-manifest-files-20261224-093027.json`。

---

## 三、包内文件与证据索引

### 3.1 报告
- `V4.0_STAGE_9_3_REPORT.md`：第 9.3 阶段完整验收报告（含 A–H 各阶段结果、验收标准逐项核对、风险、修改文件、下一阶段建议）

### 3.2 各阶段结构化证据（`evidence/`）
| 文件 | 对应阶段/内容 |
|---|---|
| `stage-a-setup.json` | 阶段 A 隔离环境、v41 副本基线、生产保护快照 |
| `stage-b-legacy-audit.json` | 阶段 B 旧资料库 30,020 / 2,647 / 1 条索引审计（结构、存在性、目录、样例文件） |
| `stage-c-migration-verification.json` | 阶段 C 迁移前后 schema/表/索引/legacy 哈希/业务表差异/FTS integrity |
| `stage-c-per-script-timing.json` | 0042–0045 各脚本隔离计时（含备份与 integrity_check） |
| `stage-e-failure-results.json` | 阶段 E 9 个失败注入用例结果（错误、备份、v41 校验、bootstrap、无孤立目录） |
| `stage-e-kill-child.log` | 阶段 E SIGKILL 测试子进程步骤日志 |
| `stage-e-process-kill.json` | 阶段 E 真实进程 SIGKILL 事务回滚结果（v41 摘要一致、WAL/SHM 状态） |
| `stage-e-postmig-kill.json` | 阶段 E 迁移提交后首次启动阶段强制终止结果与最后日志行 |
| `stage-e-postmig-startup-fail.json` / `-temp.json` | 阶段 E 迁移后首启失败（dataDir/tempDir 被占用）结果 |
| `stage-f-prod-change-after-093027.json` | 生产主库与阶段 A 基线的逐表差异（仅 settings 2 项变化） |
| `stage-f-restore-results.json` | 阶段 F 全新目录恢复结果、旧版客户端两次启动日志/窗口/退出码/恢复库复核 |
| `stage-final-production-check.json` | 阶段结束生产保护最终核查（哈希、mtime、bootstrap、备份目录、运行进程） |
| `stage-g-evidence.json` | 阶段 G 构建隔离扫描计数、out 文件哈希、迁移 SQL 哈希、打包配置检查 |
| `stage-g-verify-build-isolation.txt` | 阶段 G `verify-build-isolation.mjs` 原始校验输出 |
| `stage-final-vitest.log` | 全量自动化测试原始输出（43 文件 / 235 项通过） |
| `backup-manifest-files-20261224-093027.json` | 生产最新备份 `files-20261224-093027/manifest.json` 原始副本 |

### 3.3 原始日志文件（`evidence/`）
- `dialog-watcher.log`、`dialog-watcher2.log`、`dialog-watcher3.log`：阶段 D 原生保存对话框自动化三次尝试日志（watcher1 误匹配“Switch USB”窗口的记录见 `dialog-watcher.log`）
- `stage-e-kill-child.log`：SIGKILL 子进程步骤日志
- `stage-final-vitest.log`：全量 vitest 原始日志
- `stage-g-verify-build-isolation.txt`：构建隔离校验原始输出
- 各次 Electron 运行的 stdout/stderr 文件（`electron-*.log`、`oldclient-*.log`；实际内容多为空，运行步骤原始摘录固化在对应 JSON 的 `newLogLines`/`lastLogLines`/`stepLog` 字段中）

**原始应用日志留存说明**：隔离环境内的 `app-2026-12-24.log` 等应用日志随 `D:\_ai_temp\kelde-930` 临时目录清理，未单独复制到本包；阶段 C/D/E/F 的关键日志行已固化在报告、`stage-e-postmig-kill.json`（`lastLogLines`）、`stage-f-restore-results.json`（旧版两次启动 `newLogLines`）及阶段 B/C 的 JSON 结果中。生产日志原件仍只读保留在生产 `G:\lc\AI产出\冷却塔平台数据\logs\app-2026-12-24.log`（本阶段未修改）。

### 3.4 截图（`evidence/screens/`，共 17 张）
- 阶段 C：`stage-c-first-launch-migrated.png`
- 阶段 D：`d01-selector-menu.png`、`d02-library-after-menu-click.png`、`d03-root-folder.png`、`d04-child-folder.png`、`d05-grandchild-folder.png`、`d06-single-import.png`、`d07-folder-import-modal.png`、`d08-folder-import-finished.png`、`d09-keyword-search.png`、`d10-preview-located.png`、`d11-download.png`、`d12-business-read-check.png`、`d13-restart-library-home.png`、`d14-restart-search.png`、`d15-download-ready.png`、`d16-download-result.png`

### 3.5 其他
- `evidence/downloads/说明书.txt`：阶段 D 原生下载验证得到的文件副本（99 字节，已校验）

---

## 四、建议审核顺序

1. 先看报告〇.2 与 `stage-f-prod-change-after-093027.json`：确认生产主库 `settings` 2 项变化的来源与处置意见；
2. 看 `stage-b-legacy-audit.json` 与 `stage-c-migration-verification.json`：确认旧资料索引完整性与迁移前后对照；
3. 看 `stage-e-failure-results.json`、`stage-e-process-kill.json`、`stage-e-postmig-kill.json`：确认中断/失败回滚；
4. 看 `stage-f-restore-results.json`、`backup-manifest-files-20261224-093027.json`：确认恢复与旧版回退、备份清单 `complete=false` 风险；
5. 看 `stage-g-evidence.json`、`stage-g-verify-build-isolation.txt`、`stage-final-vitest.log`：确认构建隔离与测试统计；
6. 末看报告第八节：阶段 H 性能优化方案设计。