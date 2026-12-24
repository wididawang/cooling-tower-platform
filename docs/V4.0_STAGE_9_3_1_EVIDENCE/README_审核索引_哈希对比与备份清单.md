# KELDE V4.0 第 9.3.1 阶段 审核索引、哈希对比与备份清单

- 生成时间：2026-12-24 10:23:28（本地时间）
- 报告：`../V4.0_STAGE_9_3_1_REPORT.md`（66,554 字节，SHA-256 `4828b404f1ee453bbd23da4195dd2ec5f1822e8eb20e2ef796255d1237ffd5a8`）
- 阶段范围：只读调查、隔离验证、代码审查与方案设计；未修改业务源码/生产数据库/生产设置/生产备份/旧客户端/生产 bootstrap；未启动任何客户端；未迁移/未打包/未 Git。

## 1. 审核项快速索引

| 验收/调查项 | 结论摘要 | 证据文件 | 验证层级 |
|---|---|---|---|
| 任务 A 09:30 旧客户端连接生产来源 | 旧客户端默认 AppData bootstrap 指向生产库；启动者/触发动作无法追溯；无自动启动项/计划任务/协议/updater 支持 | `stage931-task-a-summary.json`、`stage931-task-a-windows.txt`、`stage931-task-a-windows3.txt`、`prod-log-2026-12-24.txt`、`close-trace-excerpt.txt` | 只读检查确认；安全日志/4688/Prefetch 权限不足无法确认；代码审查确认 |
| 任务 B windowBounds 写入来源 | 旧 main close 事件 saveBounds() 正常保存；当前 src/main/window.ts 同逻辑 | `code-review-locations.md`、`stage931-baseline.json`、`stage931-end-state.json` | 代码审查确认 + 只读日志/DB 对比 |
| 任务 B cadLibraryDir 写入来源 | 唯一写入路径为旧设置页 pickCadDir → settings:set → updateSettings → setSetting；旧 asar 无字面量硬编码；操作者/点击动作无法直接追溯 | `stage931-task-a-summary.json`、`code-review-locations.md`、`stage931-end-state.json`（当前设置值见只读快照 settings） | 代码审查确认；时间线证据；操作动作未直接追溯 |
| 任务 C 旧资料 17,860 文件未入 manifest 原因 | 旧/当前 backupService roots 均不包含 settings.libraryRoot/libraryRoots；旧 manifest 只有 project-data/cad-library/inbox-files 三个 root | `code-review-locations.md`、`prod-backup-manifest-files-20261224-093027.json`、`prod-backup-manifest-files-20261223-091952.json` | 代码审查确认 + 只读 manifest 确认 |
| 任务 C 旧资料只读盘点 | 旧索引 30,020；存在 17,860/缺失 12,160；实际文件 20,578 / 5,733,736,836 字节；未入索引 2,718；1 个 junction 未跟随（103 文件/4 目录） | `legacy-library-inventory.csv`、`legacy-library-indexed-missing.csv`、`legacy-library-unindexed-files.csv`、`stage931-legacy-summary.json`、`stage931-legacy-duplicates.json`、`stage931-legacy-backup-console.log` | 只读检查确认（实际只读遍历/哈希） |
| 任务 C 隔离备份 | 20,578/20,578 文件、5,733,736,836 字节全部复制成功；逐文件 SHA-256 与大小一致；0 读取/复制失败 | `legacy-library-backup-manifest.json`、`stage931-legacy-backup-console.log` | 实际隔离复制 + SHA-256 校验 |
| 任务 C 全量恢复验证 | 恢复后 20,578 文件、5,733,736,836 字节全部与 manifest SHA-256/大小一致；0 不一致/缺失/多余；DB 副本 SHA 与快照一致、integrity ok、schema 41 | `stage931-restore-verification.json`、`stage931-restore-console.log` | 实际隔离复制恢复 + 逐文件 SHA-256 复核 |
| 任务 D manifest.complete=false | complete=warnings.length===0；project-data 路径 G:\LC\AI产出\冷却塔资料 不存在 → warning；12-23 空目录存在时 true；09:30 不存在时 false | `prod-backup-manifest-files-20261224-093027.json`、`prod-backup-manifest-files-20261223-091952.json`、`code-review-locations.md`、`prod-log-2026-12-24.txt` | 代码审查确认 + 只读 manifest/日志 |
| 任务 D 轮换删除与隔离测试 | 09:30 新降级备份保留最新 1 个、旧 08:31 降级被清理；不完整新备份不挤掉最后一个 complete；6 项隔离测试通过 | `stage931-rotation-test.log` | 自动化隔离测试（vitest 6 tests passed） |
| 任务 D 08:31 旧备份副本 | 受控范围 345,531 名称检索 0 命中；回收站 0；08:31 DB/manifest/files 不可得 | `stage931-old-backup-search.json`、`prod-log-2026-12-24.txt` | 只读检索确认（受控范围） |
| 任务 D sidecar 归属与复现 | readonly 校验 WAL 备份 tmp 生成 tmp-shm(32768)/tmp-wal(0)；rename 只移 base；生产 3 组 v35/v39/v40 残留模式一致；最小修复设计未实施 | `stage931-sidecar-test.json`、`stage931-sidecar-test.log`、`stage931-end-state.json` | 只读生产清单 + 隔离复现测试 + 代码审查 |
| 任务 E 隔离路径审计修正 | 原 stage-a.py 误把 createdAt 当路径且 startswith 无边界；修正后原记录 9 路径字段全部 under D:\_ai_temp\kelde-930；边界用例通过 | `stage-a-setup-original.json`、`stage931-path-audit.json`、`stage931-path-audit-summary.txt` | 原脚本复核（代码审查）+ 修正脚本同构验证 |
| 任务 E 数据库历史绝对路径审计 | settings 路径字段、projects 10、library_files 30,020、library_dirs 2,647(+parent 2,646)、workspace 7+7、analysis_runs 100 行/104 路径、config revisions 21→0 路径，其余指定表 0 行；四类分类输出 | `stage931-path-audit.json`、`stage931-path-audit-summary.txt` | 只读快照查询 + 代码审查 |
| 生产未变更证明 | app.db SHA-256 阶段前后均为 757213...d69、大小 48,017,408、mtime 09:34:25；WAL 0；bootstrap、备份清单、旧客户端元数据未变；仅 app.db-shm mtime 因只读连接更新（内容哈希不变） | `stage931-baseline.json`、`stage931-end-state.json` | 阶段前后只读哈希/元数据对比 |

## 2. 生产数据库/配置/客户端哈希对比（阶段前后）

| 对象 | 阶段开始（基线） | 阶段结束 | 结论 |
|---|---|---|---|
| 生产 app.db 大小 | 48,017,408 | 48,017,408 | 不变 |
| 生产 app.db SHA-256 | `7572130479027c1d5db47161e7a4b86ae07d5c757c6188230a5d412adbaedd69` | `7572130479027c1d5db47161e7a4b86ae07d5c757c6188230a5d412adbaedd69` | 不变 |
| 生产 app.db mtime | 2026-12-24 09:34:25 | 2026-12-24 09:34:25 | 不变 |
| app.db-wal | 0 字节 / `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` | 0 字节 / `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` | 不变 |
| app.db-shm | 32768 字节 / `fd4c9fda9cd3f9ae7c962b0ddf37232294d55580e1aa165aa06129b8549389eb` / mtime 2026-12-24 09:44:49 | 32768 字节 / `fd4c9fda9cd3f9ae7c962b0ddf37232294d55580e1aa165aa06129b8549389eb` / mtime 2026-12-24 10:04:52 | 内容哈希不变；mtime 变化来自只读在线备份连接（非数据写入） |
| 生产 bootstrap | `c937c214d8b86f177d556761787baef21a5b29a5d9322e1e44e7d1fed68b9c1d` / 592 字节 / mtime 2026-12-23 21:20:05 | `c937c214d8b86f177d556761787baef21a5b29a5d9322e1e44e7d1fed68b9c1d` / 592 字节 / mtime 2026-12-23 21:20:05 | 不变 |
| 生产日志 `G:\lc\AI产出\冷却塔平台数据\logs\app-2026-12-24.log` | 1645 字节 / `6fe50f00433ba935252715400d056c911d20b1f9f2e7fdf11aef5b594a8cc4fb` / mtime 2026-12-24 09:34:25 | 1645 字节 / `6fe50f00433ba935252715400d056c911d20b1f9f2e7fdf11aef5b594a8cc4fb` / mtime 2026-12-24 09:34:25 | 不变 |
| 旧客户端 LCTERA.exe | 251,012,608 字节 / mtime 2026-12-23 14:27:41 | 251,012,608 字节 / mtime 2026-12-23 14:27:41 | 元数据不变 |
| 旧客户端 resources/app.asar | 69,916,698 字节 / mtime 2026-12-23 14:27:40 | 69,916,698 字节 / mtime 2026-12-23 14:27:40 | 元数据不变 |
| 旧客户端 debug.log | 588 字节 / mtime 2026-12-24 09:44:49 | 588 字节 / mtime 2026-12-24 09:44:49 | 元数据不变 |

只读快照副本 `prod-v41-snapshot.db`：48,017,408 字节，SHA-256 `aaf20ae1a1706daeee0211ef0e91cd39ecdf02c4bb7beb709205b0a0b648cfee`；integrity_check=ok，FK=0，schema 41/41 条迁移，88 表；settings=10、tower_configurations=18、customer_orders=0、projects=10、library_files=30020、library_dirs=2647、library_scan_generations=1。阶段结束相关进程为空。

生产备份文件清单（阶段结束只读核对，均未改动）：

| 文件 | 大小 | mtime | SHA-256 |
|---|---:|---|---|
| `app-20261223-091952.db` | 48,017,408 | 2026-12-23 09:19:53 | `4d8acdc1fb706a40dd4f7ce2d53e2fdd495a53b875c7dfe339d8bba8d77b4831` |
| `app-20261224-093027.db` | 48,017,408 | 2026-12-24 09:30:27 | `3404269c2ded98f218a8c2df5dfd69014ec7dce7aad63d3e903ede63ecd7d84f` |
| `pre-migrate-v35-20261223-103853.db` | 48,017,408 | 2026-12-23 10:38:53 | `6645bf7ea77603fe36b40c0db3b8ac864b94aa56c00f21dac7c8d244ebef340d` |
| `pre-migrate-v35-20261223-103853.db.tmp-shm` | 32,768 | 2026-12-23 10:38:54 | `(未计算/非DB)` |
| `pre-migrate-v35-20261223-103853.db.tmp-wal` | 0 | 2026-12-23 10:38:54 | `(未计算/非DB)` |
| `pre-migrate-v39-20261223-114813.db` | 48,017,408 | 2026-12-23 11:48:15 | `673d165f302342fe53df4c0f5d191c9447eb7201f0bf56677a0558360611054f` |
| `pre-migrate-v39-20261223-114813.db.tmp-shm` | 32,768 | 2026-12-23 11:48:18 | `(未计算/非DB)` |
| `pre-migrate-v39-20261223-114813.db.tmp-wal` | 0 | 2026-12-23 11:48:18 | `(未计算/非DB)` |
| `pre-migrate-v40-20261223-115835.db` | 48,017,408 | 2026-12-23 11:58:41 | `5b542310edd214d5a11bb5ab6d243eaa81bad5db9581157881e1a5a618730119` |
| `pre-migrate-v40-20261223-115835.db.tmp-shm` | 32,768 | 2026-12-23 11:58:43 | `(未计算/非DB)` |
| `pre-migrate-v40-20261223-115835.db.tmp-wal` | 0 | 2026-12-23 11:58:43 | `(未计算/非DB)` |

生产备份 manifest：12-23 `files-20261223-091952` complete=true、schema 35；09-30 `files-20261224-093027` complete=false、schema 41。08:31 备份已删除且受控范围无副本。

## 3. 旧资料库隔离备份与恢复清单

| 指标 | 数值 |
|---|---|
| dbIndexedTotal | 30,020 |
| dbIndexedExisting | 17,860 |
| dbIndexedMissing | 12,160 |
| actualFilesTotal | 20,578 |
| actualBytesTotal | 5,733,736,836 |
| backedUpFiles | 20,578 |
| backedUpBytes | 5,733,736,836 |
| unindexedActualFiles | 2,718 |
| unindexedBackedUpFiles | 2,718 |
| actualDirectories | 2,160 |
| sourceReadFailed | 0 |
| copyFailed | 0 |
| sourceChangedDuringBackup | 0 |
| symlinksOrNonRegular | 1 |
| walkErrors | 0 |
| duplicateContentGroups | 2,455 |
| duplicateDbPaths | 0 |

恢复验证（`stage931-restore-verification.json`）：

- 恢复文件数/字节：20,578 / 5,733,736,836
- 不一致：0；缺失/复制错误：0；多余文件：0
- allFilesMatchManifestSha256AndSize = True
- 恢复 DB 副本 SHA-256：`aaf20ae1a1706daeee0211ef0e91cd39ecdf02c4bb7beb709205b0a0b648cfee`（与快照一致=True；integrity=['ok']；schema=41）
- 恢复 DB 中 libraryRoot=G:\LC\AI产出\闭式冷却塔零件装配库；library_files 仍引用 G 盘生产旧资料路径（已记录的隔离限制，未启动客户端）

旧资料库索引说明：旧索引 30,020 条（存在 17,860 / 缺失 12,160）；未入旧索引实际文件 2,718；实际文件 20,578；1 个 junction `50-nl/09_装配体/Templates` → `C:\Users\Public\Documents\Autodesk\Inventor 2018\Templates`（目标只读统计 103 文件/4 目录/24,913,127 字节，未跟随未备份），解释了与第 9.3 阶段统计差 103 文件/4 目录。重复内容 4,451 个唯一 SHA-256，2,455 个重复组，额外重复 16,127 文件/4,112,825,738 字节。

## 4. 本证据目录文件哈希清单

| 文件 | 大小（字节） | SHA-256 |
|---|---:|---|
| `close-trace-excerpt.txt` | 764 | `3e1af70de06794032e9bf12adf8a860f4093931619e365ceb2459dc70b58fa4f` |
| `code-review-locations.md` | 7,107 | `664222e23cd32dc4fdfe010f1f7f9ded1e7069eff81874241006bbf9411e4f89` |
| `extract-old-asar.py` | 1,664 | `aca923f92eea10e917d254bb41f9e0d06eed9986c92907b3850b4544e37b7dfa` |
| `legacy-library-backup-manifest.json` | 8,412,817 | `55e927a9790799749ee88f5f8f4e760549b3ef3af0ae3ae02a1a6a3cdd41af3b` |
| `legacy-library-indexed-missing.csv` | 4,431,050 | `4ff77cc2c8be37e306230d3f913e245791494fe3fcc7fe93acd383a9c3727abe` |
| `legacy-library-inventory.csv` | 7,037,934 | `34408844075ffa896eb0e914153db04a2860ba3c2544a445771d6491ef4ce3a4` |
| `legacy-library-unindexed-files.csv` | 453,909 | `8e191516dffea237e63e4e50d5614a858bd5ddf8e3498112523279cd0bbabf28` |
| `prod-backup-manifest-files-20261223-091952.json` | 2,707 | `f3a41c21526603d3619de8e2b7fc7a8fc0ba76f959f3106c1eba581a459f9226` |
| `prod-backup-manifest-files-20261224-093027.json` | 2,708 | `ec4b09b0c9a6e115de111b56ba4eba6746e538be841c62e6f7d96635f222e255` |
| `prod-log-2026-12-24.txt` | 1,645 | `6fe50f00433ba935252715400d056c911d20b1f9f2e7fdf11aef5b594a8cc4fb` |
| `sidecar-test2.cjs` | 3,686 | `fb958c00544f73da72e37a8705cf8e072c022c48eaa383aec16e959561ee7ddd` |
| `stage-a-setup-original.json` | 6,640 | `6212c054870e814a39a5212d8bbcff643b3a82e78aa2df12a92dc07da1db92ab` |
| `stage931-baseline.json` | 8,712 | `1343c583503bd78df67e3959d421fc290d420d1ff66d08d7fccbbd7752209e68` |
| `stage931-baseline.py` | 4,703 | `dfd40c0b7757af175a9d854bd327c432f2831bfb6694d0dcf33245cbbc1748e0` |
| `stage931-end-state.json` | 6,814 | `c4590d87c3520a557728021afdbaa8c7968827aaf34c0b43cf2e63bb7d5ff767` |
| `stage931-end-state.py` | 6,171 | `daec1cc63aad2f9b29b6f116955908c1ea7d4853af979100e3fdecfdff15bc93` |
| `stage931-legacy-backup-console.log` | 10,798 | `9d8e4095c8ba0aad6e4d2a048dcff4aa75672bc89b805078aab2969018c9e53a` |
| `stage931-legacy-backup.py` | 12,694 | `10d598e6ed484b976901514d51ae01680c2b7bf5dff99e3580a4aa1974321f36` |
| `stage931-legacy-duplicates.json` | 5,492 | `7f12e74865a01d0e472996d74d0f9e7cedd90e75e5a548987199b8bb3a33ba41` |
| `stage931-legacy-summary.json` | 2,798 | `d16cc03ca75aee613d310aceffc1f69cea516d1720c08e34b617d6470d0544d0` |
| `stage931-legacy-summary.py` | 2,242 | `9fc60496384a48bcabfe48b1e2599f4f398dd7d69ca8a85f8b254ff400bc203f` |
| `stage931-old-backup-search.json` | 766 | `862d8baf8e064355e78e9943de1bf58722d126f384157276293328bfe63ba9c1` |
| `stage931-path-audit-summary.txt` | 22,063 | `2a3ccd13bbdd07a91af8637aef4b063b197ba0bb4256fb889e70298466df8beb` |
| `stage931-path-audit.json` | 29,480 | `1acaaa1d74531991ba709d5f97095086d0f0b3a52b3a3ffb26170566297561e1` |
| `stage931-path-audit.py` | 19,160 | `ea90fd172ff91becddc09b30873c97da9aa90031e5e550c76ec06ac7bd61b279` |
| `stage931-restore-console.log` | 4,077 | `39d284a1fae02c5a599c891a95b7a722923dda574ab29ed14f092b0faf648625` |
| `stage931-restore-verification.json` | 2,501 | `509c093e58ec53e16f43528791a7c5333dd9b4d865d12d2fab4d4116ef21b080` |
| `stage931-restore-verify.py` | 6,068 | `69f9c7c434254d273df9fe273b641aa2f137f9233c8ace486226b20bb88fae18` |
| `stage931-rotation-test.log` | 861 | `d965ad436ff03513f92aa48e82f6b6e30522c4cb0fb0c4a91dd7c4cfdbf239b7` |
| `stage931-sidecar-test.json` | 3,665 | `93a91ce1aa96a6e13c0940e071f764a67ef513583b3c8267745f3f93aa4f66f8` |
| `stage931-sidecar-test.log` | 4,007 | `241d6d76b228fcce339e0a446bf3cceaf7adcfcfb31707c8653273423e1af458` |
| `stage931-task-a-summary.json` | 5,336 | `0cd17f4cf4b180de59816f4ab9809e0bd2feb3bfcf0ef20249f5ce2c6cf3f5c3` |
| `stage931-task-a-windows.txt` | 873 | `ed611645a4133f0a061578089fa85c80cd6473ddffa7ee320afe7d13044f22b8` |
| `stage931-task-a-windows3.txt` | 678 | `fe6fe1078af2671af4bcdaff65505305d58dabac45a70a4e3d49ea12f29ee227` |

说明：`D:\_ai_temp\kelde-931` 下的隔离备份目录（5.73GB）、恢复测试目录（5.73GB）、旧客户端解压审查目录、快照和测试工作目录均在报告与证据保存后按收尾要求清理；本证据目录保留清单 CSV、备份 manifest、恢复验证 JSON、日志和脚本。隔离备份副本不是生产备份；清理后旧资料唯一真实副本仍在 `G:\LC\AI产出\闭式冷却塔零件装配库`，正式备份仍未纳入该目录（见报告第 4、10 节）。
