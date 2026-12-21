# 科尔德冷却设备技术平台 V1.16.0

单机 Windows 桌面程序，管理冷却塔项目从需求、设计、拆解、CAD、采购、库存、组装、质量到售后的全套业务数据。

当前版本（V1.16.0，schema 31，无新增迁移）在 V1.15.0 基础上完成数据安全、导出、构建隔离、页面拆分与运行时升级，主要能力：

- **数据安全与备份恢复**：同一次启动的全部待执行迁移在单个事务内执行，任一失败整批回滚且不写成功日志；备份先写 `.staging-*` 暂存目录、资料与数据库都就绪后再整套发布，保留名额只按完整备份计算，资料不完整的降级备份只保留最新一份，不挤掉完整备份；恢复改为两阶段提交（数据库与收件箱附件全部准备校验后再切换），附件阶段失败自动回滚数据库，回滚也失败时错误文案给出实际状态、旧库暂存路径与人工恢复方法，不再误报“原数据库没有改动”。

- **项目与技术资料**：项目台账、合同识别、规范目录与附件、技术资料管理（技术档案 + 只读资料索引）、产品技术数据库、冷却塔项目文件、设计工作台。
- **型号主数据**：标准型号、别名、合并、候选映射表导出/导入、回填批次与回滚。
- **采购与库存**：采购清单（单台用料 × 台数、草稿预览、BOM 齐套、按模板导出 Excel、CAD 归档）、库存材料台账/流水/退库/导入导出、采购跟踪与收货记录、库存安全库存/预留/盘点。
- **售后与质量**：设备档案（关键字搜索）、服务工单（设备/状态/关键字筛选）、质量检验（状态/项目/关键字筛选），均支持导出 Excel 与 A4 打印台账（带筛选时按当前筛选导出/打印）；删除设备会同时归档其下服务工单，可在「归档记录」恢复。
- **日常工作**：首页工作台、任务中心（列表/看板）、日历时间线、快速收件箱、通知中心（自动同步、可配置规则）、项目里程碑与交付、客户需求、供应商与报价、报表中心（按时间区间统计，可下钻明细；点卡片后「导出当前明细」按该卡片指标过滤并写入口径说明，明细与导出共用同一统计时间的“今天”边界，跨午夜条数一致）。
- **AI 助手**：只做本机资料检索与草稿，人工采纳后才会写入正式数据。
- **业务导出**：售后、质量、报表三处导出现在都先确定保存路径（用户取消不读业务数据），再在单个只读事务里取同一份快照，最后把工作簿写入同目录临时文件并原子改名；写盘失败不破坏已有文件、不留下半成品 `.xlsx`。采购与库存导出保持原有临时文件写法。
- **工程与运行时**：测试钩子（导出直写、自动截图、隔离配置目录）只在 `KELDE_SMOKE=1` 冒烟构建存在，正式 `out/main` 三个环境变量名零残留；采购页、单台用料页拆分为多文件入口；运行时升级至 Electron 45.8.2、better-sqlite3 13.2.0（N-API 10 预编译）、electron-vite 4.0.0、electron-builder 26.18.0、@types/node 24.19.5（Vite 5.4.21、pdfjs-dist、exceljs 不变）；原界面交互与业务口径不变。
- 界面统一设计令牌，支持深色 / 浅色 / 高对比度主题。

历史说明：项目最初 P0 只做骨架，后续版本依次加入台账、产品库、采购/库存、日常工作中心与业务闭环，当前以本版本为准。

## 环境要求

- Windows 10/11 x64
- Node.js 20 或 22 LTS x64（已验证 Node 22.23.2 / npm 10.9.8）
- `better-sqlite3` 13.2.0 随包提供 Windows x64 N-API 10 预编译二进制，Electron 45 与 Node 22 都能直接加载，**不再需要为 Electron ABI 重新编译，也不需要 Visual Studio Build Tools**；`npm run rebuild` 现在只做加载校验。
- Electron 45 的 npm 包不再通过 postinstall 自动下载运行时，首次运行 `npm run rebuild`、`npm run dev` 或 `npm run smoke` 时会按需下载到 `node_modules/electron/dist/`；国内网络可先设置镜像：

项目根目录 `.npmrc` 设置 `ignore-scripts=true`：`better-sqlite3` 13 使用包内 N-API 预编译、`electron` 45 也没有 postinstall，跳过依赖安装脚本可避免 npm 在无 Visual Studio 的机器上尝试 `node-gyp rebuild`。`npm ci` 后运行一次 `npm run rebuild`：它会加载 `better-sqlite3` 内存库做校验，并通过 `require('electron')` 在缺少 Electron 运行时（45.8.2）时按需下载；之后 `npm run check:all` 也可直接运行（冒烟脚本发现缺少 Electron 时会自动调用 `node_modules/electron/install.js`）。

```powershell
$env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
npm ci
npm run rebuild      # 校验 better-sqlite3 N-API 预编译，并在缺少 Electron 运行时（45.8.2）时下载
```

## 命令

```bash
npm run dev          # 开发运行
npm run rebuild      # 校验 Electron 运行时（缺则下载）与 better-sqlite3 N-API 预编译
npm run typecheck    # 主进程 + 渲染层类型检查
npm run lint         # ESLint
npm run test         # vitest 单元测试
npm run check        # typecheck + lint + test + electron-vite build + build-vendor
npm run smoke        # 每次先清空 out-smoke/，再以 KELDE_SMOKE=1 重建到 out-smoke/ 并隔离启动，多分辨率截图 + 售后/质量/报表三条导出回读校验
npm run verify:build # 只读递归校验正式 out/main 不含三个非生产钩子与截图代码、冒烟 out-smoke/main 三个标记齐全，防止构建串味（可用参数指定待检查目录）
npm run check:all    # check（正式 out/）+ smoke（out-smoke/）+ verify:build；两者物理隔离，check:all 结束正式 out/ 仍是生产构建
npm run build        # 编译到 out/ 并生成 out/vendor/exceljs.cjs
npm run build:win    # 编译并打 Windows NSIS 安装包，产物在 release/
```

## 代码怎么分

- `src/main`：窗口、数据库初始化与迁移、存储位置引导、备份/恢复、IPC 注册与可信调用校验（不碰业务表结构以外的界面逻辑）。
- `src/preload`：白名单 API，统一返回 `{ ok: true, data } | { ok: false, error }`。
- `src/shared`：主进程与渲染层共用的类型、通道常量、口径纯函数（筛选、事件统计、打印 HTML 等）。
- `src/renderer/src`：界面、路由与 hooks。
- `src/features/<模块>`：一个功能一个目录，`main/` 是数据库与 IPC 实现，`ui/` 是页面，`types.ts` 是该模块类型。主要模块：
  - `project` / `recognition` / `documents`：项目台账、合同识别、附件与目录
  - `products` / `library` / `workspace` / `design` / `towers` / `parts` / `cutting` / `assembly`：产品库、技术资料、项目文件、设计工作台与塔型/板件/切割/组装
  - `purchase`：采购单、草稿生成、导出、CAD 归档
  - `inventory`：库存台账、流水、退库、导入导出
  - `business`：日常工作与业务闭环（任务周边以外的通知、里程碑、供应商报价、采购跟踪、库存安全齐套、客户需求、质量、售后、报表、AI 助手、型号主数据、归档记录）
  - `workcenter`：任务中心、日历、收件箱、首页总览
  - `dashboard` / `settings` / `help`：首页、设置（数据位置/备份/日志）、帮助中心

### 打包时的三个坑

1. electron-builder 会解压 `winCodeSign` 工具包，里面含 macOS 的符号链接，**普通权限下解压会失败**（报 `Cannot create symbolic link`）。用管理员身份运行一次打包命令，或在 Windows 设置里打开“开发者模式”即可，之后就缓存好了。
2. 首次打包要从 GitHub 下 Electron 运行时和 NSIS 工具，国内容易超时。`electron-builder.yml` 里已把 Electron 运行时指向 npmmirror；NSIS/工具包再补一个环境变量：

```bash
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
npm run build:win
```

3. **ExcelJS 不能只靠 node_modules 收集**：`exceljs` 在 devDependencies，且它有一串很深的纯 JS 传递依赖，electron-builder 收集 asar 时会漏包，打出来的客户端一导出就报 `Cannot find module`。所以 `scripts/build-vendor.mjs` 会把 exceljs 连同依赖打成 `out/vendor/exceljs.cjs`；业务侧导出统一走 `loadExcelJs()`（主进程公共层 `src/main/utils/excelRuntime.ts` 优先加载 `out/vendor/exceljs.cjs`，开发态回退 node_modules；`purchase/main/excelBase.ts` 仅做 re-export 兼容，`business/main/excelSheet.ts` 从公共层导入并转出 `loadExcelJS()` 给售后/质量导出与报表导出共用）。`npm run build` / `build:win` 已包含 build-vendor，**不要跳过**；`npm run check:all` 的 smoke 会用隔离库真实触发三条导出并回读 xlsx 作为门禁。

   非生产钩子仅在冒烟构建存在：由构建期常量 `__KELDE_SMOKE__` 控制（见 `electron.vite.config.ts`，main / preload / renderer 统一注入）：只有 `KELDE_SMOKE=1` 构建的冒烟产物（固定输出到 `out-smoke/`，不覆盖正式 `out/`；`npm run smoke` 每次 `--build` 开头会先清空重建）才包含导出直写（`KELDE_SMOKE_EXPORT_DIR`）、自动截图（`KELDE_CAPTURE_PLAN`，截图模块为独立动态导入）和隔离配置目录（`KELDE_BOOTSTRAP_DIR`）三个入口；**正式构建恒为 false，这些分支和动态导入在编译期消除**，正式安装包里设置这三个环境变量也不会生效，导出照常弹保存对话框、正常读取默认 `%APPDATA%\KeldeCoolingPlatform` 配置。`release/` 和正式 `out/` 只认 `npm run build` 的产物；**`out-smoke/` 仅用于冒烟，禁止对 `out-smoke/` 执行 electron-builder 打包**。`npm run verify:build` 会递归扫描 `out/main` 下全部 `.js`，确认三个环境变量名命中总数均为 0；扫描 `out-smoke/main` 下 `.js`，确认三个标记各至少命中 1 次，并逐项打印六个检查结果，任一不符即报错退出；支持 `--out <目录> --out-smoke <目录>` 或位置参数指定待检查目录（用于打包后解出的 app.asar 目录核对），默认仍检查项目根目录 `out/` 与 `out-smoke/`；`npm run check:all` 末尾已包含该步骤。若日后需要给打包产物跑冒烟，另用 `KELDE_SMOKE_EXE` 指向冒烟构建产物，不复用 `out-smoke/` 打正式包。

## 数据落位

程序首次启动会探测本机已有数据库，并让用户明确选择一个存储位置（legacy / portable / custom 三选一，记在 `%APPDATA%\KeldeCoolingPlatform\bootstrap-storage.json`；仅冒烟构建可由 `KELDE_BOOTSTRAP_DIR` 指向隔离配置目录，正式构建不读取该环境变量）。选定后进程内只认这一组路径，配置的位置不可写时会直接提示并停止，不会偷偷在 AppData 新建空库；旧版 G 盘库与 AppData 库同时存在时会让用户二选一，未选中的库原样保留。之后可在设置页显式迁移（先复制并校验，再重启生效）。

| 模式 | 数据库 | 程序数据（日志等） | 备份 | 临时文件 |
| --- | --- | --- | --- | --- |
| legacy（G 盘默认） | `G:\LC\AI产出\冷却塔平台数据库\app.db` | `G:\LC\AI产出\冷却塔平台数据` | `G:\LC\AI产出\冷却塔平台备份` | `G:\LC\AI产出\冷却塔平台临时` |
| portable（本机 AppData） | `%APPDATA%\KeldeCoolingPlatform\database\app.db` | `...\KeldeCoolingPlatform\data` | `...\KeldeCoolingPlatform\backups` | `...\KeldeCoolingPlatform\temp` |
| custom（自选目录） | `<根目录>\冷却塔平台数据库\app.db` | `<根目录>\冷却塔平台数据` | `<根目录>\冷却塔平台备份` | `<根目录>\冷却塔平台临时` |

legacy 模式默认资料根目录 `G:\LC\AI产出\冷却塔资料`，资料库默认 `G:\LC`，采购/库存/CAD 库在 `G:\LC\AI产出\` 下对应子目录；portable 与 custom 各自使用配置里的对应目录。资料根目录、各业务库目录和备份保留数量都能在设置页修改。

### 备份

- 数据库：每日自动 + 手动，`app-YYYYMMDD-HHMMSS.db` 在线快照，默认保留 30 份（可改）；从备份恢复前会自动再留一份 `-pre-restore.db`（保留最近 3 份，不占日常名额）。备份先写入 `.staging-*` 暂存目录，资料副本与 manifest 就绪后再整套发布；保留名额只按完整备份计算，资料不完整（manifest `complete=false`）的降级备份只保留最新一份，不挤掉完整备份。
- 文件副本：与数据库同时间戳的 `files-YYYYMMDD-HHMMSS/` 目录，包含项目资料、CAD 库和收件箱附件，附 `manifest.json`（v2，逐文件 SHA-256），最多保留 7 份。恢复时数据库与收件箱附件先全部准备校验再切换，附件阶段失败自动回滚数据库；回滚失败会提示实际使用的数据库和 `-pre-restore` / retired 暂存路径，不再声称原数据库没有改动。
- 项目目录规范（新建项目时自动创建）：

```
<资料根目录>/<项目编号>/
 ├─ 01_合同与技术方案/
 ├─ 02_三维图纸/
 ├─ 03_拆解清单/
 ├─ 04_CAD切割文件/
 ├─ 05_采购清单/
 ├─ 06_组装记录/
 └─ 99_归档/
```

## 已完成的功能

- **项目台账**：增删改查、状态、软删、最近删除；项目详情页按分类登记附件（自动大小与 SHA-256，归档只是改名移到 `99_归档`）；合同识别塔型/台数草稿需人工核对。
- **产品与技术资料**：产品技术数据库（典型参数档案、Excel 导入）、技术资料管理（技术档案分页、资料索引只读扫描 `G:\lc` 源目录，不复制不改名）。
- **型号主数据**：标准型号/别名、合并、候选回填与批次回滚、CSV 导出导入。
- **采购与库存**：采购清单、单台用料、草稿生成与校验、BOM 齐套、导出 Excel 与 CAD 归档、库存台账/流水/退库/导入导出、采购跟踪与收货记录/冲销、安全库存/预留/盘点。
- **售后与质量**：设备档案与服务工单、质量检验计划→检验→整改→复验→关闭事件链；筛选条件写入地址栏（`as.*` / `q.*`，售后标签页 `as.tab` 并兼容旧裸 `tab`），平均关闭天数按首次关闭事件计算（兼容历史「关闭」动作，未知动作在估算口径里标出并通过只读通道 `business:event-action-stats` 提供诊断，缺事件回退估算并标注「含估算」，页面统计走主进程聚合 `business:after-sales-stats` 且与导出一致支持设备关键字筛选）；删除设备级联归档工单，归档记录可单独恢复工单（前提设备未归档）或一键恢复设备及名下全部工单，恢复审计标记 `restoredBy=single/cascade` 并记录完整工单列表。
- **日常工作**：首页工作台、任务中心、日历、收件箱、通知中心（自动同步、规则可配）、里程碑与交付、客户需求、供应商与报价、报表中心（时间区间与本地日期口径统一，筛选边界按运行机器本地日期起止含当天；质量 4 张卡和售后 3 张卡都可点开明细，明细、卡片与「导出当前明细」共用同一口径函数及统计时间；导出仅支持质量/工单两类指标，口径说明写明指标与条数；售后未知动作诊断排除已归档工单，与导出汇总计数一致）。
- **AI 助手**：本地检索与草稿，人工采纳。
- **界面**：深色/浅色/高对比度主题、统一设计系统与弹窗/确认交互、1366×768 起多分辨率适配。

## 代码结构要点

- 渲染层不碰 `fs`、不引 `node:`；能力全部经 `channels.ts` + `preload` 白名单暴露。
- 每个 IPC handler 用 zod 校验入参，统一返回 `{ ok: true, data } | { ok: false, error }`；错误在主进程捕获写日志。写通道在 `handle(..., { syncNotification: true })` 显式声明是否在成功后触发通知同步（不再按通道名猜）；新增写通道要同步审阅 `src/main/ipc/notifySync.test.ts` 的清单。
- 迁移：启动时扫描 `src/main/db/migrations/*.sql`（当前到 0031），按文件名只执行未执行的版本；升级前先备份，备份失败阻断迁移。同一次启动的全部待执行迁移在同一个 SQLite 事务内执行，任一 SQL 或迁移记录写入失败整批回滚，成功日志只在提交后写出；待执行文件先做版本号前置校验（拒绝非正版本、重复版本、1..最大版本缺号）。新增迁移只能追加 `00NN_*.sql`，不改旧迁移，不在迁移文件里写 BEGIN/COMMIT 或 VACUUM。
- 删除业务记录一般为软删除（归档），可在「归档记录」恢复；数据库维护走事务并写审计。

## 加功能的固定流程

1. `src/shared/types.ts` 或对应 feature 的 `types.ts` 加类型
2. `src/features/<模块>/main/` 加实现，在该模块 `ipc.ts` 注册通道（写操作记得 `{ syncNotification: true }`）
3. `src/shared/channels.ts` 加通道常量，`src/preload/index.ts` 加白名单方法，界面调 `window.api.xxx`
4. 配 `*.test.ts` 用例，跑 `npm run check:all`

## 已知限制

- 单机单用户，无登录权限、云同步、自动更新。
- 板件清单、切割批次、组装核对仍在规划中，导航有「规划」标记，不读写业务数据。
- 备份包含数据库与项目资料/CAD 库/收件箱附件三个托管目录，不复制 `G:\lc` 业务资料根目录本身（资料索引用的是只读索引）。
- 报表中的库存安全/预留/盘点为当前快照口径，不随时间区间变化。
- 台账筛选、事件统计与报表汇总都在主进程内存中过滤；V1.13 N8（SQL 下推）因生产库业务记录 0 条未达“单表 > 5000 条”的门槛，按方案不执行，等数据量达到门槛再评估。
- 非生产钩子（导出直写、自动截图、隔离配置目录）仅在 `out-smoke/` 的 KELDE_SMOKE=1 冒烟产物里存在；正式安装包（`out/`，不加该环境变量构建）在编译期已消除这些入口，设置相应环境变量也不会生效，导出会正常弹保存框；`out-smoke/` 禁止用于打包。
- 报表「回访到期」按打开报表时的统计时间判定“今天”（回访日期不晚于今天即到期）；跨天后不刷新汇总直接点明细或「导出当前明细」，仍沿用该次统计时间，弹窗内已写明；不带统计时间的旧调用按当前时刻。