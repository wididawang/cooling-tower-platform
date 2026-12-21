# KELDE V3.0 精密工业指挥中心 · 改造与验收记录

> 基线：V1.17.2 业务功能与数据逻辑  
> 当前版本：3.0.0  
> 范围：应用框架 + 首页、产品技术数据库、项目管理、生产工作区四个核心页面的结构改造 + 全站 V3.0 设计层（所有业务模块）  
> 边界：本轮未修改 `src/main/**`、`src/preload/**`、`src/shared/channels.ts` 生产代码；数据库迁移/Repository/Service 的业务规则未改；CSV 导出只读取渲染层已有的 `filtered` 数据。临时冒烟 DOM 探针已回退/移除。

## 1. 完成内容

### 1.1 应用框架

- `src/renderer/src/components/AppLayout.tsx`
  - 导航按六个业务中心重组：工作中心、技术中心、供应链中心、质量服务中心、生产中心、系统中心。
  - 保留全部 28 个入口、原路由、折叠/展开、菜单记忆、快捷搜索、侧栏底部版本/备份/系统状态。
  - 当前分组使用青色边线/背景强调；图标统一 Lucide 线性图标；收起侧栏后用图标 + 标题/悬停提示识别。
  - 顶部保留业务中心/页面路径、全局搜索、快捷操作、通知、外观/系统状态、设置/帮助/版本；不删除任何菜单，不改页面地址。

### 1.2 首页：生产运营指挥中心

- `src/features/dashboard/ui/page.tsx`
  - 顶部 `v3-hero` 品牌主视觉：KELDE 科尔德 / PRECISION INDUSTRIAL COMMAND / 生产运营指挥中心 / V3.0 / REAL DATA / 统计时间 / 数据状态。
  - 首屏四组真实指标：项目总数、在制生产、今日待办、逾期任务；数字来自现有聚合/接口，无数据显示“暂无/—”，不伪造设备在线率、OEE、产能或库存趋势。
  - 保留自定义工作台、项目态势、生产进度、趋势、待办、流程、快捷工作区等原有功能；布局升级为“标题区 + 指标区 + 项目/供应链/生产/待办/快捷入口”。
  - 全站设计层把首页 KPI、面板、按钮、表格统一到 V3.0 基线；`ReferenceCommandCenter` 的旧参考面板保留内容，但去掉强发光/强渐变，改为分层金属蓝灰。

### 1.3 产品技术数据库：工程档案中心

- 新文件 `src/features/products/ui/ReferenceProductBoard.tsx`
  - 三栏工程档案：系列索引 / 型号列表 / 产品档案（技术参数、图纸、相关附件、应用案例、版本历史、修改记录、来源与版本）。
  - 参数按原有字段分组；空值显示“未填写/—”，不补全；修改历史保留。
- `src/features/products/ui/page.tsx`
  - 页眉改 `ENGINEERING ARCHIVE · V3.0`，说明三栏用途与空值/导入规则。
  - 顶部“产品档案”列表头，明确点击型号进入完整档案。
  - 新增“导出 CSV”：导出当前筛选结果（产品编号/名称/塔型/系列/类别/吨位/冷却量/散热面积/状态/更新时间/来源），含 BOM，便于 Excel 打开；只读取渲染层 `filtered`，不改数据库。
  - 保留新增/编辑/停用/删除/Excel 导入/导入向导/参数修改历史；数据来自现有 IPC 与 Repository。
  - 全站设计层使三栏面板、筛选工具条、数据表、状态徽章与分页符合 V3.0 基线。

### 1.4 项目管理：项目概览 + 工作列表/看板

- `src/features/project/ui/Projects.tsx`
  - 新增“项目概览”六格（设计中/切割中/组装中/已交付/已暂停/合计），点击阶段卡片可只看该状态。
  - 保留阶段筛选、搜索、状态筛选、分页/加载/空态、合同拖拽识别、新建/编辑/删除/恢复/最近删除。
  - 新增“列表/卡片”视图切换：列表为批量工作表；卡片展示编号、名称、客户、塔型、合同、状态、更新时间与详情/编辑/删除入口。
  - 卡片不伪造进度/里程碑；明确说明阶段、里程碑与采购/生产关系进入项目详情。
- `src/features/project/ui/ProjectDetail.tsx`
  - 保留原有项目身份区、合同与方案/图纸/其它文件/板件/切割/采购/装配标签、附件/图纸/资料/编辑/删除/收藏/打开目录等操作。
  - 未新增虚假流程/数据；关联区域只展示已有数据。
  - 全站设计层使项目概览卡片、列表行、详情标签/附件区符合 V3.0 基线。

### 1.5 生产工作区：设计 + 板件/切割/组装

- `src/features/design/ui/page.tsx`
  - 新增统一生产执行流程导航：`00 设计工作台 / 01 板件清单 / 02 切割批次 / 03 组装核对`，当前页高亮，点击跳转。
  - 流程明确标注“导航示意，不自动判断当前生产阶段”；设计是前置工作，板件/切割/组装状态以各自页面真实数据为准。
  - 保留参数输入、目标结构树、模型预览、建模任务、日志、落地路径、零件/装配统计等业务逻辑。
  - 全站设计层使流程步骤、参数面板、结构树、任务/日志区符合 V3.0 基线。
- `src/features/parts/ui/page.tsx`、`src/features/cutting/ui/page.tsx`、`src/features/assembly/ui/page.tsx`
  - 继续使用 `ProductionFlow` 统一的“生产执行流程”条（1 板件清单 / 2 切割批次 / 3 组装核对），当前页高亮，点击跳转。
  - 保留项目选择器、版本/批次/检查表、导入/导出、哈希校验、签核/审计等原有流程与数据逻辑。
  - 全站设计层使生产流程条、项目选择器、空态/提示、操作按钮符合 V3.0 基线；25 单台用料页面使用自定义表单/网格布局，未强行套用通用面板类，但页面标题/按钮/主题仍统一。

### 1.6 全站 V3.0 设计层（新增/强化）

- `src/renderer/src/styles/v3-industrial.css`
  - 页面壳：`.v3-page-shell`（12px 节奏）、`.v3-page-header` 短 accent 刻度、10px eyebrow、23px 标题、无标题发光。
  - 面板：`.card/.tech-panel/.ref-panel` 分层金属蓝灰（`--surface-2` → `--surface-1`）、1px 细线、12px 圆角、弱内/外阴影；`.tech-panel::before` 保留 1px 顶轨但降低强度。
  - KPI：`.kpi-card` 去掉 `::after` 光晕，数字 26–28px、无 text-shadow；保留 KPI 网格布局。
  - 按钮：`.btn/.btn-primary/.btn-danger/.btn-ghost` 8px 圆角、主操作冰川青实色、危险红、幽灵透明；hover 仅 1px 位移 + 弱阴影；loading/disabled 保留。
  - 徽章：`.chip` 10.5px / 6px 圆角；语义色保留，去掉多余光晕。
  - 表格：`.data-table` 表头 10.5px 大写/字母距、sticky、紧凑行高、数字等宽、选中行青色条款；悬停/选中只用青色，不使用整行发光。
  - 工具条/抽屉/弹窗：`.toolbar-sticky > *` 面板化；`.drawer-panel/.modal-panel` 16px 圆角 + 顶部 2px accent；不使用玻璃拟态/满屏发光。
  - 参考面板：`.refc-*` 保留内容，去掉 `::before/::after` 强光晕、KPI 图标改为平坦表面 + 细边，进度条/环只保留基础颜色。
  - 主题终局：`index.css` 末尾 `html[data-theme='dark']` 强基线（发光按钮、径向渐变面板、表头渐变）会覆盖全局层；`v3-industrial.css` 末尾用 `html[data-theme=...]` 同等/更高特异性 + `!important` 补齐深色/浅色/高对比度，确保主题切换后仍为 V3.0。
  - 动效：只用 opacity/transform，140–200ms；支持 `prefers-reduced-motion` 与 `data-motion='off'`；不参与输入/滚动/表格/弹窗。
- **组件钩子**：`PageHeader/PageTemplate/MetricCard/Card/Badge/Button/DataTable/FilterBar` 增加 `data-v3` 属性，便于自动化/后续样式锚定；样式仍以语义 class + 主题 token 为主，不是只靠 data 属性。
- **覆盖范围**：29 个业务路由均经 `PageTemplate/PageHeader`；任务/日历/收件箱/通知/里程碑/供应商/齐套/需求/质量/售后/报表/助手/型号/归档/项目/资料/产品/工作区/设计/板件/切割/BOM/单台用料/库存/组装/帮助/设置均落到同一页面标题、面板、按钮、表格、KPI 与主题规则。各模块保留业务特点（库存突出数量/出入库、质量突出检查/整改、资料突出文件/版本），不为了统一模板破坏流程。
- **Tailwind/design tokens**：`tailwind.config.js` 已有语义颜色/圆角/阴影/动画 token，V3.0 直接消费 `index.css` 的 RGB 三元组；未改业务数据或 IPC。

### 1.7 设计系统与文档

- `src/renderer/src/styles/v3-industrial.css`（新文件）
  - V3.0 页面层 token/组件：`v3-hero`、`v3-page-head`、`v3-project-card`、`v3-list-head`、`v3-design-flow`、`ref-board`/`ref-product-*`、`flow-grid`、`v3-state-line` 等。
  - 深海军蓝/石墨蓝背景、金属蓝灰分层面板、冰川青/电光蓝强调、少量紫色辅助、成功/预警/异常语义色；细线边框、适度圆角、统一 Lucide 图标。
  - 动效只用 opacity/transform，140–200ms，支持 `prefers-reduced-motion` 与 `data-motion='off'`。
- `docs/UI_DESIGN_SYSTEM.md`
  - 版本更新为 3.0.0，补充 V3.0 视觉规范、六个业务中心、四个核心页面布局、全站设计层/主题终局、数据边界与验收要求。
- `docs/V3_0_IMPLEMENTATION.md`
  - 当前改造与验收记录（本文件）。
- `docs/screenshots/v3.0/`
  - 实际冒烟运行截图：34 张，覆盖 29 个业务路由 + 导出/种子/详情步骤，1600×900 为主（导出 1366×768）。四个核心页面为首页、产品三栏档案、项目列表/看板/详情、设计/板件/切割/组装。

## 2. 其他模块的处理

- 其他模块（任务/日历/收件箱/通知、客户需求/技术资料、采购/库存/供应商/齐套、质量/售后/里程碑/归档/报表、资料检索/帮助/设置）**不逐页重写业务结构**，但已通过全站 V3.0 设计层统一：页面标题/eyebrow、通用面板/卡片、按钮、徽章、表格、KPI、工具条、抽屉/弹窗、深色/浅色/高对比度。
- 保留各模块业务特点：库存突出数量/出入库、质量突出检查/整改、技术资料突出文件/版本、生产流程条/项目选择器；不为了“统一模板”删改功能或数据。
- 25 单台用料页面使用自定义表单/网格布局，DOM 探针显示 0 个通用 `.tech-panel/.card/.ref-panel`，但 23 个按钮、无横向溢出；其页面标题/主题/按钮仍落到 V3.0 规则。若后续要把该页完全纳入通用卡片体系，可再做局部结构调整，不影响当前业务。
- 冒烟数据为测试项目（T-2026-001/002）与应用自带产品型号，仅用于界面/流程验证；不是用户生产数据。

## 3. 数据与安全边界

- 本轮未修改 `src/main/**`、`src/preload/**`、`src/shared/channels.ts` 生产代码；数据库迁移/Repository/Service 的业务规则未改；IPC 协议、备份/恢复核心逻辑、文件存储核心逻辑未改。
- 临时修改的 `src/main/smoke/captureScreens.ts` 仅用于截图 DOM 探针，已回退为原始日志行为；临时 harness 脚本 `smoke-capture-all.mjs` / `smoke-css-probe.mjs` 已移除，不进入最终源码。
- CSV 导出只读取页面已有的 `filtered` 数据，不连接数据库、不生成假记录。
- 首页/项目/产品/生产所有数字均来自现有聚合/接口；无数据显示“暂无/—/0 项”并说明原因，不模拟设备在线率、OEE、产能、库存趋势或质量合格率。
- 冒烟数据为测试项目（T-2026-001/002）与应用自带产品型号，仅用于界面/流程验证；不是用户生产数据。

## 4. 验证结果（真实执行）

| 命令 | 结果 |
| --- | --- |
| `npm run check`（typecheck + lint + 427 tests + build + vendor） | 通过（exit 0；64 test files / 427 tests） |
| `npm run check:recovery` | 通过（exit 0；5 files / 27 tests） |
| `npm run smoke` | 通过（exit 0；10 张多分辨率截图 + 3 条台账导出回读正常） |
| 扩展全量冒烟（临时 harness，已移除） | 33 张截图 + 3 条导出；29 个路由 DOM 探针；0 横向溢出；产品 12/12、项目 2/2、项目详情可打开、设计 00–03、板件/切割/组装可选中 T-2026-002 并显示流程/空态；25 单台用料 0 个通用面板（自定义网格）但 23 个按钮、无溢出 |
| CSS 计算样式探针（临时，已移除） | 标题 23px / 无 text-shadow / `#f4fbff`；eyebrow 10px / 1.8px / `rgb(121,236,255)`；面板 `linear-gradient(rgba(14,45,82,.94), rgba(10,33,62,.99))` / `border: 1px solid rgba(36,82,122,.9)` / 12px / 弱阴影；`.btn-primary` `rgb(45,205,255)` 实色 / `#04141f` 文字 / 8px / 600 / 弱阴影；表头 10.5px / uppercase / sticky |
| `npm run build:win` | 通过（exit 0；Electron 45.8.2 / NSIS x64；`release/keerde-cooling-3.0.0-setup.exe`） |
| Windows 安装包 | `dist/KELDE-Setup-3.0.0.exe`，128 MB，SHA-256 `f96ba8a0a8f317590e998cbf6a829e89947b3674777e7ebf02c2aedf0b4b9215`；未代码签名，首次运行可能出现 SmartScreen/系统提示 |

说明：`npm run check` 已覆盖 TypeScript、ESLint、427 个单元/集成测试、生产构建与 vendor；`check:recovery` 覆盖备份/恢复故障注入；`smoke` 实际启动 Electron 并截图/导出。扩展全量冒烟的 DOM 探针/截图来自临时 harness，harness 已移除，但截图已归档到 `docs/screenshots/v3.0/`。

尚未逐项人工点击 125%/150% 窗口缩放、全部弹窗、导入/导出 UI 与备份恢复 UI；建议在目标 Windows 机器执行 `npm run check:all` 后完成该部分人工回归。自动化通过不等于人工 UX 逐项通过；本记录如实标注。

## 5. 截图

`docs/screenshots/v3.0/`（34 张，实际渲染，不是设计图；测试数据会随用户数据变化）

| 文件 | 内容 |
| --- | --- |
| `01-home.png` | 首页：KELDE 主视觉、真实指标、项目/生产/供应链/待办/快捷入口（测试数据：2 项目、12 产品、1 项设计） |
| `02-product-archive.png` | 产品技术数据库三栏：系列索引 12/12、型号列表、技术参数/图纸/附件/案例/版本历史 |
| `03-project-lifecycle.png` | 项目详情：T-2026-002、身份区、合同与方案/图纸/其它文件/板件/切割/采购/装配 |
| `04-project-ledger.png` | 项目台账列表：2 项目（1 设计/1 已交付）、项目概览、阶段筛选 |
| `05-design-studio.png` | 设计工作台：00–03 流程、塔型/参数/结构树/零件 96/装配 17/输出目录 |
| `06-parts-list.png` | 板件清单：项目 T-2026-002、生产流程 1/0/0、版本列表与空态 |
| `07-cut-batches.png` | 切割批次：项目 T-2026-002、生产流程 1/0/0、批次列表与空态 |
| `08-assembly-check.png` | 组装核对：项目 T-2026-002、生产流程 1/0/0、检查表模板与空态 |
| `09-models.png` | 型号主数据：8 条记录/数据表/筛选 |
| `10-suppliers.png` | 供应商与采购跟踪：供应商/跟踪标签/操作 |
| `11-quality.png` | 质量管理：检验流程/状态/空态/新建计划 |
| `12-reports.png` | 报表中心：12 个面板/图表/导出入口 |
| `13-settings.png` | 设置：主题/数据/备份/恢复/版本等分组 |
| `14-help.png` | 帮助中心：10 个面板/文档/导航 |
| `15-inventory.png` | 库存材料：2 面板/库存列表/筛选 |
| `16-unit-materials.png` | 单台用料：自定义表单/网格、23 个按钮、无通用面板 |
| `17-workspace.png` | 冷却塔项目文件：2 面板/资料目录/操作 |
| `18-archive.png` | 归档记录：1 面板/归档列表/操作 |
| `19-assistant.png` | AI 智能助手：1 面板/对话/快捷入口 |
| `20-calendar.png` | 日历时间线：2 面板/日期/事件 |
| `21-tasks.png` | 任务中心：2 面板/列表/看板/新建 |
| `22-inbox.png` | 快速收件箱：2 面板/消息/操作 |
| `23-notifications.png` | 通知中心：1 面板/通知/分类/已读 |
| `24-milestones.png` | 项目里程碑：6 面板/里程碑/进度 |
| `25-requirements.png` | 客户需求：1 面板/需求/筛选 |
| `26-aftersales.png` | 售后服务：2 面板/工单/状态 |
| `27-bom.png` | 采购订单：4 面板/BOM/明细/操作 |

四个核心页面：`01-home.png`、`02-product-archive.png`、`03-project-lifecycle.png`（+ `04-project-ledger.png` 列表/看板）、`05-design-studio.png` / `06-parts-list.png` / `07-cut-batches.png` / `08-assembly-check.png`（生产执行）。

## 6. 源码 ZIP / 安装包

- `KELDE-V3.0-source-final.zip`：463 个文件 / 16.61 MiB；包含 `src/`、`scripts/`、配置、`docs/`（含本记录与 34 张截图）；排除 `node_modules/`、`node_modules.shared/`、`out/`、`out-smoke/`、`dist/`、`release/`、`.git/`、日志/备份。解压后按原项目执行 `npm install` 并构建；ZIP 不含依赖与构建产物。旧的 `KELDE-V3.0-source.zip` 因 Windows 文件锁未替换，交付以 `-final` 副本为准。
- `dist/KELDE-Setup-3.0.0.exe`：3.0.0 Windows NSIS x64 安装包（128 MB，SHA-256 见第 4 节）；未代码签名。
- `release/keerde-cooling-3.0.0-setup.exe`：electron-builder 原始输出；`dist/` 提供规范命名副本。