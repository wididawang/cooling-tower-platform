# 冷却塔技术平台（P0 骨架）

单机 Windows 桌面程序，管理"合同/方案 → 三维建模 → 拆板件/导 CAD → 激光切割 → 采购 → 组装"这条链的主账本。

本期（P0）只做骨架：工程结构、数据库与迁移机制、项目台账（增删改查）、仪表盘、每日自动备份、项目目录规范落地、设置页。板件/切割/采购/组装只放占位页。

## 环境要求

- Windows 10/11 x64
- Node.js 18 及以上（建议 20 LTS）
- `better-sqlite3` 是原生模块，`npm install` 结束时会自动为 Electron 重建（postinstall）

### 本机没有 C++ 生成工具时（postinstall 报 "Could not find any Visual Studio installation"）

有两条路，二选一：

1. 装 Visual Studio Build Tools 的“使用 C++ 的桌面开发”工作负载，然后 `npm run rebuild`；
2. 直接用官方预编译包（不需要编译器），以 Electron 33.4.11 为例：

```bash
npm install --ignore-scripts
node node_modules/electron/install.js
cd node_modules/better-sqlite3
npx prebuild-install -r electron -t 33.4.11 -a x64
```

`prebuild-install` 会下载 `better_sqlite3.node` 并放到 `build/Release/`，之后 `npm run dev` 即可正常运行。
仓库里如果留了 `better_sqlite3.node`，也可以直接手工复制进 `node_modules/better-sqlite3/build/Release/`。

## 命令

```bash
npm install          # 安装依赖（postinstall 会自动为 Electron 重建原生模块）
npm run dev          # 开发运行
npm run typecheck    # 主进程 + 渲染层类型检查
npm run build        # 编译到 out/
npm run build:win    # 编译并打 Windows NSIS 安装包，产物在 release/
```

### 打包时的两个坑

1. electron-builder 会解压 `winCodeSign` 工具包，里面含 macOS 的符号链接，**普通权限下解压会失败**（报 `Cannot create symbolic link`）。用管理员身份运行一次打包命令，或在 Windows 设置里打开“开发者模式”即可，之后就缓存好了。
2. 首次打包要从 GitHub 下 Electron 运行时和 NSIS 工具，国内容易超时。`electron-builder.yml` 里已把 Electron 运行时指向 npmmirror；NSIS/工具包再补一个环境变量：

```bash
set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
npm run build:win
```

## 数据落位

| 内容 | 位置 |
| --- | --- |
| 数据库 | `%APPDATA%\CoolingPlatform\data\app.db`（WAL 模式） |
| 备份 | `%APPDATA%\CoolingPlatform\backups\app-YYYYMMDD-HHmmss.db`（默认保留 30 份） |
| 日志 | `%APPDATA%\CoolingPlatform\logs\app-YYYY-MM-DD.log` |
| 项目资料 | 由设置页决定，默认 `D:\冷却塔资料\<项目编号>\` |

项目目录规范（新建项目时自动创建）：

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

- **P0**：项目台账（增删改查、状态、软删）、仪表盘统计、设置（资料根目录 / 备份份数）、数据库备份与每日自动备份、项目 7 个子目录自动生成。
- **P1**：项目详情页（合同与方案 / 图纸 / 其它文件三个 Tab），附件按分类上传并复制进对应子目录、自动算大小与 SHA-256、同名自动加序号；可改版本、在资源管理器定位；"归档"只是移到 `99_归档` 并按时间戳改名，不真删。图纸可按图号登记（项目内图号唯一）、改名称与版本、删登记（不动文件）。
- **P2 资料库**：直接索引 `G:\lc` 既有文件（默认根目录可在设置里改），只读文件名 / 大小 / 修改时间，**不复制、不搬动、不改名**。扫描后按“闭式冷却塔 / 开式冷却塔 / 未分类”分类筛选，可按关键字、文件类型、目录树查；单文件可改分类，整个目录也能一键归类（人工分类重扫后仍保留）。点文件名用系统默认程序打开，可“定位”到资源管理器。“导出索引”会在 `G:\lc\AI产出\资料索引\` 生成 `资料索引.json` 与 `资料索引.csv`，给以后按文字查文件用。
- **P3 冷却塔项目文件**：页面分「查询界面 / 塔型界面」两屏，顶部两个按钮切换。塔型界面按型号建卡片（改名、备注、拖入文件或文件夹，按 Inventor / CAD / 表格 / PDF / 图片 / 三维模型 / 压缩包 / 其他 拆成小卡片，卡片可折叠）；查询界面只有一张居中查询窗口，输入型号只按卡片名匹配（100T 同时认 100t / 100-T / 100吨），下面只列匹配到的塔型卡片，点卡片弹一张覆盖当前界面的详细内容卡，列该卡文件，点文件名打开原文件。全程只读：改 / 删先确认，确认后只跳原文件目录。
- **P4 采购清单**（第一版）：导航第三位，页面按用户给的「冷却塔订单配置表」模板排。左边订单列表，右边是按模板的 13 个组件分组表（序号 1~13：板件 / 风机 / 填料 / 冷却器 / 弯头 / 喷淋水泵 / 循环水泵 / 水箱 / 电控柜 / 五金件 / 电加热管 / PVC 板 / 进出管径），空组件显示「未填 + 添加」，底部有合计与备注行；抬头含型号 / 数量 / 单位名称 / 发货日期 / 发货地址 / 联系电话 / 下单日期，可点「编辑订单信息」改。不含单价。「按资料库生成草稿」按型号在物料库的单台标准用量 × 台数铺明细，每行标来源（资料库 / 历史 / 手工），数量可直接改；同型号历史订单有同规格行但数量不同时，只在该行备注标红「历史：订单号 数量」，不自动改数。物料库来自「冷却塔参数表·采购清单」「PVC 板规格数量表」，历史订单来自 5 份真实配置表。另有两个按钮：「导出 Excel」按同一模板重建工作表（标题、抬头、表头、13 组纵向合并、合计、备注、下单日期，不带单价），保存后自动打开；「分析合同 / 技术方案」选 pdf/doc/docx/xlsx/txt，用本地规则抓型号与台数（不联网、不调外部模型），识别结果可改后一键建单并生成草稿，多份文件型号或台数不一致会在弹窗里提示，扫描件或写法特殊的老文档可能读不全。

## 代码结构要点

- `src/main` 只处理文件、数据库、系统能力；渲染层不碰 `fs`、不引 `node:`。
- IPC 通道名集中在 `src/shared/channels.ts`，主进程 / preload / 界面三处共用同一常量。
- 每个 IPC handler 用 zod 校验入参，统一返回 `{ ok: true, data } | { ok: false, error }`，异常一律在主进程捕获并写日志，不外抛。
- 迁移：启动时扫描 `src/main/db/migrations/*.sql`，按文件名排序，比对 `schema_migrations` 只执行未执行的版本，可重复启动。
- 删除项目为软删除（写 `deleted_at`），不会删除磁盘上的任何文件。

## 加功能的固定流程（三件套）

1. `shared/types.ts` 加类型
2. `main/services/xxx.ts` + `main/ipc/xxx.ts` 加实现与通道
3. `shared/channels.ts` 加通道常量，`preload/index.ts` 加白名单方法，界面调 `window.api.xxx`

## 已知限制

- P0 的自动/手动备份只包含数据库快照，不包含项目资料目录（`files/`）；启用附件功能后需要把附件目录一并纳入备份。
- 资料根目录默认 `D:\冷却塔资料`；机器没有 D 盘时，新建项目会自动回退到"文档\冷却塔资料"并在设置页体现。

## 本期明确不做

板件清单 / 切割批次 / 组装核对的实际功能、Inventor/CAD 集成、登录权限、云同步、自动更新、项目编号修改。

- **手机 / 浏览器预览**：`preview/index.html` 是把采购清单模块按真实数据（5 张历史配置表 + 1 张演示草稿）做的网页版预览，单文件、手机可直接看，点订单切换、点「分析合同」看识别弹窗。订单配置表的型号、单位、台数、日期、地址、电话，以及每行的规格、数量、备注都能直接点开改；改动存在浏览器本地（localStorage），不动桌面端数据库，页脚可一键重置。桌面端才是真正干活的地方，这一页用来在手机上看效果、试填。
