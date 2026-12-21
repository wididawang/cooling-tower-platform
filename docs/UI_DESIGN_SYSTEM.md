# 科尔德冷却设备技术平台 · UI 设计系统

版本：V3.0.0（精密工业指挥中心；V1.17.2 业务数据与 IPC 契约保持） 
方向：**Precision Industrial Futurism（高端工业数字化控制中心）**  
唯一真源：`src/renderer/src/styles/index.css`（主题变量与通用类） + `src/renderer/src/styles/v3-industrial.css`（V3.0 页面层） + `tailwind.config.js`（令牌映射）。

本文件约束所有业务页面与公共组件。页面不得自行定义一套颜色、阴影或动画；需要新样式时先补令牌或公共组件，再在页面中使用。

---

## 1. 设计原则

1. **像控制中心，不像电子表格**：深色工业底、克制的分区、清晰的数据层级；主色只给关键数据、选中态和主操作，避免整页发亮。
2. **数据优先，不加装饰性噪音**：所有指标、图表、状态必须来自真实接口或真实聚合；不编造趋势、增长率、进度百分比。
3. **一套系统贯穿全站**：应用外壳、首页、台账、详情、工作流页面共用令牌、公共组件与四种页面模板，不允许只改首页或只叠 CSS。
4. **稳定为先**：视觉重构不改业务规则、数据库结构、IPC 契约与文件存储逻辑；按钮位置、字段与操作流程保持可用。
5. **可访问与可降级**：键盘可操作、焦点可见、颜色不是唯一信息载体；三套主题与“减少动态效果”都必须可用。

---

## 2. 颜色与主题令牌

颜色在 `index.css` 中以 **RGB 三元组**定义（如 `--accent-rgb: 53 208 223`），Tailwind 通过 `rgb(var(--token-rgb) / <alpha-value>)` 消费，因此同一类名天然支持透明度修饰（`bg-brand/10`、`border-critical/40`）。

### 2.1 语义颜色

| Tailwind 类 | 变量 | 用途 |
| --- | --- | --- |
| `app` / `app-elevated` | `--app-bg-rgb` / `--app-bg-elevated-rgb` | 应用底色、下沉/抬升区域 |
| `sidebar` | `--sidebar-rgb` | 侧栏 |
| `surface1` / `surface2` / `surface3` | `--surface-1/2/3-rgb` | 卡片、悬浮区、内嵌槽位 |
| `line` / `strong` | `--line-rgb` / `--line-strong-rgb` | 常规分隔线、强边框/表头 |
| `brand` | `--accent-rgb` | 主品牌青色：选中、链接、核心数据、主按钮 |
| `info` | `--accent-2-rgb` | 信息蓝：次级数据系列、链接辅助 |
| `success` | `--ok-rgb` | 成功、已完成、正常状态 |
| `warning` | `--warn-rgb` | 预警、今日待办、待备份、等待确认 |
| `critical` | `--danger-rgb` | 错误、逾期、缺失、危险操作 |
| `violet` | `--purple-rgb` | **仅用于 AI / 智能分析 / 资料检索**，状态与业务分类不使用 |
| `primary` / `secondary` / `tertiary` | `--text-rgb` / `--text-2-rgb` / `--text-3-rgb` | 主文字、说明文字、弱提示 |

状态语义固定，不因页面而变：

- 正常 / 已完成 / 已交付：`success`（绿）
- 今日到期 / 待处理 / 预警：`warning`（琥珀）
- 逾期 / 失败 / 原文件缺失 / 不可恢复：`critical`（红）
- 进行中 / 当前阶段 / 可点击数据：`brand`（青）
- 中性 / 停用 / 历史：`tertiary` + `surface` 系列

兼容层：`brand / accent / cyan / ok / warn / danger / panel / surface / card / raised / line / ink / muted / subtle` 与 `slate-50…950` 仍保留，但全部映射到主题变量，新代码优先使用语义令牌。业务页面禁止写死 `#0b1b2a`、`rgba(45,212,231,…)` 等色值；图表内联色也使用 `rgb(var(--xxx-rgb))` 或 `stroke-* / fill-* / bg-*` 类。

### 2.2 深色主题品牌基准色（与 V2.1 参考方案对齐）

深色主题基准色统一如下。RGB 三元组是 `index.css` 中的唯一实现值；下列 HEX 仅用于设计核对，不应在业务页面内联硬编码。

| 语义 | HEX | RGB 三元组 | 对应令牌 |
| --- | --- | --- | --- |
| 应用背景 | `#071522` | `7 21 34` | `--app-bg-rgb` |
| 应用壳层 | `#0B1D2D` | `11 29 45` | `--app-bg-elevated-rgb` |
| 侧栏 | `#091B2A` | `9 27 42` | `--sidebar-rgb` |
| 主面板 | `#10283D` | `16 40 61` | `--surface-1-rgb` |
| 浮层面板 | `#16364F` | `22 54 79` | `--surface-2-rgb` |
| 冰川青 | `#35D0DF` | `53 208 223` | `--accent-rgb` |
| 电光蓝 | `#4B8BFF` | `75 139 255` | `--accent-2-rgb` |
| AI 紫 | `#8B7CFF` | `139 124 255` | `--purple-rgb` |
| 成功 | `#31C48D` | `49 196 141` | `--ok-rgb` |
| 警告 | `#F2B84B` | `242 184 75` | `--warn-rgb` |
| 危险 | `#F06B78` | `240 107 120` | `--danger-rgb` |

浅色和高对比度主题仍通过同一组语义令牌重新映射，不受本次深色基准色调整影响。

### 2.3 三套主题

| 主题 | 触发 | 特点 |
| --- | --- | --- |
| 深色（默认） | 无属性或 `html[data-theme='dark']` | 深蓝工业底、青色品牌、卡片有细顶边光轨 |
| 浅色 | `html[data-theme='light']` | 浅灰蓝底、白卡片、深青品牌；关闭网格/装饰发光 |
| 高对比度 | `html[data-theme='contrast']` | 纯黑底、高亮文字与强边框、去阴影与装饰渐变 |

`src/renderer/src/utils/theme.ts` 负责写入 `data-theme` 与 `data-motion`，并派发 `kelde:appearance-changed`。切换主题时所有令牌即时重映射，不刷新页面、不改业务状态。

---

## 3. 布局、间距与圆角

| 项 | 值 / 类 | 说明 |
| --- | --- | --- |
| 侧栏宽 / 收起 | `232px` / `64px`（`--sidebar-width` / `--sidebar-collapsed`） | 折叠状态存 `kelde:sidebar-collapsed` |
| 品牌区 / 顶栏高 | `68px` / `58px` | 侧栏顶部品牌区与顶栏对齐 |
| 页面内边距 | 主内容区 `p-4` | 卡片间距统一 `gap-4` / `page-stack` |
| 圆角 | `rounded-ctl` 8px、`rounded-card` 12px、`rounded-dialog` 16px | 按钮/输入框用 `ctl`，卡片用 `card`，弹窗用 `dialog` |
| 阴影 | `shadow-card`、`shadow-elevated`、`shadow-pop`、`shadow-dialog` | 高对比度主题自动关闭 |
| 桌面断点 | `1280 / 1366 / 1600 / 1920` | 主内容在 1280 仍保持两栏可读；更窄时单列回落 |

响应式遵循桌面优先：多栏网格使用 `xl:`，1280 以下自动堆叠；表格容器保留横向滚动，不挤压列到不可读。

---

## 4. 字体与字阶

- 字体：`Microsoft YaHei UI` / `Microsoft YaHei` / `Segoe UI`；数字与编码使用 `.num`（等宽数字 + `tabular-nums`）。
- 页面标题：`PageHeader` 内 `text-[22px]`；面板标题 14px semibold；正文/表格 12–13px；辅助说明 11px。
- 数字层级：强调数值 28–32px semibold；指标单位 11–12px `tertiary`；表格内数字不大于 13px。
- 英文眉题：`.section-label` / `page-eyebrow`，10–11px、大写、`tracking-[0.12em~0.18em]`，用于分区定位，不堆叠多行英文。

---

## 5. 公共组件（`src/renderer/src/components/ui`）

| 组件 | 关键约定 |
| --- | --- |
| `Button` | 变体 `primary / secondary(默认) / ghost / danger`，尺寸 `sm / md`，`loading` 时禁用并显示旋转图标；主按钮 hover 扫光一次 |
| `IconButton` | 仅图标按钮必须带 `aria-label` / `title` |
| `MetricCard` | 首页与各模块 KPI 通用：`label/value/unit/icon/tone/hint/footer/loading/active/onClick`；数值变化用 `animate-count-in`；不要伪造趋势箭头 |
| `Card` | `variant: default / interactive / selected / warning / critical / elevated`，保留 `interactive/padded` |
| `PageHeader` | 页面唯一主标题区：左侧 2px 品牌条、`eyebrow/title/description/actions/meta/badge`；业务页不要自制另一套页头 |
| `PageTemplate` | 页面骨架：`dashboard / list / detail / workflow` 四种模板，支持 `toolbar`（sticky）、`stepper`、`aside`、`fill` |
| `Badge` / `.chip-*` | 状态圆点用 `bg-current`，颜色由语义变体决定；状态不能只靠颜色区分，需带文字 |
| `Tabs` | 左右键 / Home / End 切换，roving `tabIndex`，支持计数徽标 |
| `DataTable` / `FilterBar` | 统一表头、行高、筛选条间距；空态与加载态走公共组件 |
| `Dialog` / `Drawer` | `.modal-backdrop` / `.modal-panel` / `.drawer-panel`；焦点陷阱、Esc 关闭、滚动锁；Drawer 同样支持 Tab 循环 |
| `Toast` | 右上角、顶栏下 12px（`top: calc(var(--topbar-height) + 12px)`），不遮挡主操作；类型图标导出为 `TOAST_ICONS` |
| `EmptyState` / `Skeleton` | 空态有标题、说明和可选操作；骨架默认多列，避免整块灰框 |
| `ConfirmDialog` | 危险操作统一二次确认，危险按钮用 `danger` 变体 |
| `Progress` / `Stepper` / `Tooltip` | 进度条用主题色；步骤条区分当前/完成/未开始；Tooltip 不承载唯一关键信息 |

新增页面时优先组合以上组件；同类按钮不得再出现“本页特有”的圆角、渐变或字号。

---

## 6. 页面模板与业务页面约定

### dashboard（首页：KELDE Industrial Command Center）
顶部 `PageHeader`（标题 + 工作台布局收纳 + 刷新 + 立即备份）→ 指挥中心横幅 `command-hero`（静态网格/轨道装饰、真实日期与视图说明、4 个快捷真实入口）→ 空库 4 步引导（仅无数据时）→ 5 个紧凑 KPI（`MetricCard compact` + `AnimatedNumber`，均来自真实聚合）→ 收藏条 → 日常工作中心 → 项目态势（`InsightsPanel`，7/30 天切换、图例筛选、阶段分布、风险项目、资料热力）→ 供应链与库存摘要（采购/库存材料/资料索引/原文件缺失四张真实卡片 + 最近采购单）→ 生产执行摘要（设计中/切割中/组装中 + 在制占比条 + 生产三页入口）→ 产品系列分布与备份安全 → 最近活动统一时间线 → 快捷工作区。刷新失败保留上次有效数据并显示警示条；旧版工作台区块隐藏键仍兼容读取。

### 业务模块统一视觉（第四、五轮落地）
- 面板统一 `tech-panel`（细分隔线、顶部边缘光、hover 边框提亮），面板标题建议带 `.section-label` 英文眉题与中文标题；业务列表面板标题区使用 `BusinessUi.SectionCard`（左侧品牌渐变小竖条 + 标题 + 说明）。
- 选中态统一：`border-brand/55 bg-brand/10` + 左侧 `inset 2px` 品牌光轨；状态标签用 `chip-*` 语义类（`chip-ok / chip-warn / chip-danger / chip-cyan / chip-info`）。
- 产品数据库：宽屏（≥1750px）左侧系列索引导航（全部系列 + 各系列真实计数，可点击筛选），≥1600px 双栏（主列表 + 390px 详情）；详情标题带 `ENGINEERING ARCHIVE` 眉题与 01/02/03 字段分组。
- 技术资料库：`DocsTab` 工具栏/分类/列表/详情与 `IndexTab` 双栏统一 `tech-panel`，详情带 `TECHNICAL ARCHIVE` 眉题。
- 项目台账：无筛选时按真实 5 状态显示阶段总览条（点击筛选）；筛选条 `toolbar-sticky`；项目详情顶部 4 项真实信息条 + 横向可滚动现代 Tab 栏。
- 采购：侧栏订单列表与详情各面板 `tech-panel`，订单侧栏带 `PURCHASE ORDERS` 眉题，选中订单品牌光轨；订单头 `ORDER DOSSIER` 档案标题。
- 库存：顶部 4 格真实库存概览（当前清单 / 有库存 / 零库存 / 库存合计），表格容器 `tech-panel`，零库存行名称带 `chip-warn`。
- 生产：板件清单 / 切割批次 / 组装核对页顶部共用 `ProductionFlow` 三步流程条（高亮当前步骤、可跳转、不改业务状态）；具体工序数字只来自真实接口，不做无数据数字孪生。
- 质量：顶部 `INSPECTION FLOW` 检验闭环条（按状态真实计数，可点击筛选）；售后：顶部 `SERVICE PULSE` 售后态势条（按真实工单状态计数与设备/工单总数）。

### 应用外壳
侧栏 28 个入口按 6 个业务域分组（总览 / 技术管理 / 业务管理 / 业务闭环 / 设计生产 / 系统），分组折叠记忆存 `kelde:nav-collapsed-groups`，当前路由所在分组自动展开。侧栏品牌区含 Logo 脉冲状态点与 `KELDE` 版本徽章；顶栏 `topbar-glass` 玻璃层 + 真实状态点。路径、搜索（Ctrl+K、Esc、↑↓、Enter）、任务、通知、备份、帮助、设置与版本入口保持可用；侧栏底部显示数据服务与备份的真实状态摘要。

### list（台账/列表）
`PageTemplate variant="list"` + `PageHeader` + 筛选/搜索工具条（`toolbar`）+ 主表格/卡片 + 分页。工具条在滚动时保持可见；空态与无筛选结果区分文案。

### detail（详情）
`PageTemplate variant="detail"` + 返回路径 + 概览信息卡 + 关联记录分区；右侧辅助栏用 `aside`，1280 以下自动收到主列下方。危险操作与编辑操作不得混在主按钮组里。

### workflow（工作流/看板/配置）
`PageTemplate variant="workflow"` + 步骤条（`stepper`）或分栏任务区 + 明确的主操作区；流程步骤不得因换皮改变顺序或校验规则。

---

## 7. 动效规范（V2.1 强动效，M0–M4）

强度通过“短时、局部、响应输入”实现，不通过全局持续动画实现。

| 级别 | 令牌 / 类 / 组件 | 用途 |
| --- | --- | --- |
| M0 微反馈 | `.motion-fast/base`、`btn` hover 过渡 | 按钮、链接、边框、颜色 120–180ms 反馈 |
| M1 组件反馈 | `.btn-primary::after` / `animate-glow-sweep`（0.65s 单次）、`.kpi-card::before` / `scan-line`（hover 单次）、选中态左光轨 | 主按钮扫光、指标卡顶部扫描光、选中态品牌光轨 |
| M2 页面过渡 | `--motion-page 200ms`、`.animate-page-in`、`.rise-in`、`.stagger-item`（45ms 级联）、`.modal-backdrop/.modal-panel/.drawer-panel` | 页面仅淡入；卡片/列表短促上浮；弹窗 200ms 淡入 + 轻微缩放；抽屉右侧滑入 |
| M3 数据反馈 | `--motion-count 360ms`、`AnimatedNumber` | 指标数值变化时 rAF 平滑滚动并 rAF 清理；首帧直接显示真实值；`prefers-reduced-motion` 或 `data-motion='off'` 时直接切换 |
| M4 品牌动效 | `StartupCurtain`（`startup-curtain*`，约 0.92s，其中停留 0.68s，≤1.2s） | 启动时一次性 KELDE 品牌过渡层，`pointer-events:none` 不阻塞加载；减少动态效果时不渲染 |
| 导航能量光轨 | `.nav-link-active::after` / `nav-energy`（0.9s 单次） | 路由切换选中项时单次扫过 |
| 状态指示 | `animate-pulse-status`、`.sidebar-brand-pulse` | 仅小圆点状态指示使用，不做大面积呼吸动画 |

硬约束（已按第六轮审计收紧）：

- 不做无限循环装饰动画；首页指挥横幅光晕 `.command-hero-glow` 为静态径向光，不再呼吸；启动幕扫描与导航光轨改为有限次数/单次。唯一保留的循环动画是小尺寸状态点脉冲与 `Skeleton` 加载占位。
- 不使用弹跳、旋转大图、页面级缩放过渡、全屏粒子、鼠标跟随光斑；`topbar-glass` 仅对 58px 顶栏做 14px 模糊。
- 页面出现只淡入、不位移整页；卡片 hover 最多 1px 位移或边框/阴影变化；动画主要使用 opacity/transform。
- `prefers-reduced-motion: reduce` 与 `html[data-motion='off']` 下关闭全部动画与过渡（含启动幕、数字滚动），设置页与外观设置可切换“减少动态效果”。

---

## 8. 可访问性与桌面适配

- 焦点态统一 `.focus-ring` / `focus-visible:ring-2 ring-brand/50`，不得 `outline: none` 后不补焦点样式。
- 图标按钮必须有 `aria-label`；纯装饰图标/光轨 `aria-hidden="true"`。
- 弹窗/抽屉打开时焦点进入容器、Tab 循环、Esc 关闭、关闭后焦点归还触发元素；背景滚动锁定。
- 文字与背景对比以 WCAG AA 为目标，高对比度主题进一步强化边框与文字。
- 桌面分辨率检查：1280×720、1366×768、1600×900、1920×1080；Windows 缩放 100% / 125% / 150% 下不得出现文字裁切、按钮重叠、表格不可滚动。
- 三套主题 × 关键页面（首页、项目台账、产品库、技术资料、设置等）逐一截图验收；浅色主题下不得出现深色残留块。

---

## 9. 变更流程

1. 新需求先在 `index.css` / `tailwind.config.js` 补令牌，或在 `components/ui/` 补公共组件。
2. 页面只组合公共组件与 `PageTemplate`，不复制颜色 hex、不新写独立动画。
3. 同步更新本文件中的令牌表、组件约定或模板说明。
4. 跑 `npm run typecheck`、`npm run lint`、`npm run test`、`npm run build`，再做三主题截图/冒烟回归。

---

## 10. 公共组件调用示例

```tsx
// 页面骨架：列表页（标题区 + 吸顶筛选 + 内容）
<PageTemplate
  variant="list"
  eyebrow="PRODUCT DATABASE"
  title="产品技术数据库"
  description="冷却塔型号档案与参数"
  actions={<Button variant="primary" icon={<Plus size={14} />} onClick={openCreate}>新增产品</Button>}
  toolbar={<FilterBar result="显示 12 / 12 个型号"><input className="input h-8" aria-label="搜索产品" /></FilterBar>}
>
  <Card className="overflow-hidden"><DataTable ... /></Card>
</PageTemplate>

// 指标卡：数值只来自真实聚合
<MetricCard label="产品型号" value={stats.total} unit="个" tone="cyan" hint="含停用型号" />

// 表单/详情弹窗：统一焦点陷阱与关闭行为
<Dialog open={open} title="编辑产品" onClose={close} footer={<Button variant="primary" onClick={save}>保存</Button>}>…</Dialog>

// 状态徽章：颜色 + 文字同时表达
<Badge tone="ok" dot>在用</Badge>
<Badge tone="critical">原文件缺失</Badge>
```

按钮变体速查：`primary` 主操作（一屏一个主按钮，hover 扫光一次）、`secondary` 常规操作、`ghost` 弱操作/工具栏、`danger` 删除与不可逆操作；`loading` 时自动禁用并显示旋转图标。`Card` 变体：`default / interactive / selected / warning / critical / elevated`。

---

## 11. V3.0 精密工业指挥中心（2026-12-21 落地）

V3.0 不是换颜色皮肤，而是在保留 V1.17.2 全部业务功能、IPC 契约与数据逻辑的前提下，重做应用框架和四个核心页面的信息层级。

### 11.1 视觉收敛

- 主背景：深海军蓝 / 石墨蓝（现有 `--app-bg-rgb` / `--sidebar-rgb` / `--surface-1-rgb`），面板用金属蓝灰分层，不使用大量玻璃模糊。
- 品牌强调：冰川青 `--accent-rgb` 与电光蓝 `--accent-2-rgb` 仅用于选中、链接、主按钮、当前流程与关键数据；紫色只保留 AI/智能辅助信息。
- 状态：成功绿、预警琥珀、异常红，均与既有语义令牌一致，不新增颜色。
- 圆角：卡片 12px、控件 8px、弹窗 16px；边框用细线 + 低对比度，重点区域用 1px 强边/顶轨。
- 字体：Microsoft YaHei UI 为主，等宽数字/编码；标题偏工程仪表，正文 12–13px，辅助 10.5–11px。
- 动效：页面进入、卡片悬停、流程当前步骤；只用 `opacity`/`transform`，时长 140–200ms，支持 `prefers-reduced-motion` 与 `data-motion='off'`；不让动画参与输入、滚动、表格或弹窗。

### 11.2 应用框架：六个业务中心

侧栏保持全部 28 个入口和原路由，只按业务域重新分组：

| 业务中心 | 现有入口 |
| --- | --- |
| 工作中心 | 首页、任务中心、日历时间线、快速收件箱、通知中心 |
| 技术中心 | 项目台账、客户需求、冷却塔项目文件、产品技术数据库、型号主数据、技术资料管理 |
| 供应链中心 | 采购清单、单台用料、库存材料、供应商与采购、库存安全齐套 |
| 质量服务中心 | 质量管理、售后服务、项目里程碑、归档记录、报表中心 |
| 生产中心 | 设计工作台、板件清单、切割批次、组装核对 |
| 系统中心 | 资料检索、帮助中心、设置 |

顶栏保留“业务中心/页面路径 + 全局搜索 + 快捷操作 + 通知 + 备份/系统状态 + 设置/帮助/版本”；不删除、不改址。收起侧栏仍用图标 + 标题/悬停提示识别，分组折叠记忆与全局搜索快捷键保持。

### 11.3 首页：生产运营指挥中心

新增 `v3-hero` 品牌主视觉：KELDE 科尔德 / PRECISION INDUSTRIAL COMMAND、V3.0、REAL DATA、统计时间；右侧“数据已加载 / 只读聚合 / 本地 SQLite”状态；下方 4 组真实指标（项目总数、在制生产、今日待办、逾期任务）。`ReferenceCommandCenter` 继续承载项目态势、生产进度、趋势、待办、流程与快捷工作区。所有数字来自现有聚合/接口；无数据显示“暂无/—”，不模拟设备在线率、OEE、产能或库存趋势。

### 11.4 产品技术数据库：工程档案中心

页面已是三栏：系列索引 / 型号列表 / 产品档案（参数分组、关联技术资料、修改记录、来源与版本）。V3.0 补充：

- 页眉改 `ENGINEERING ARCHIVE · V3.0`，说明“系列索引 / 型号列表 / 技术参数与关联资料”。
- 顶部新增“产品档案”列表头，明确点击型号进入完整档案。
- 新增“导出 CSV”：导出当前筛选结果（产品编号/名称/塔型/系列/类别/吨位/冷却量/散热面积/状态/更新时间/来源），含 BOM 便于 Excel 打开；不改数据库。
- 保留新增/编辑/停用/删除/Excel 导入/导入向导/参数修改历史；空值一律显示“未填写/—”，不补全。

### 11.5 项目管理：项目概览 + 工作列表/看板

- 新增“项目概览”六格：设计中/切割中/组装中/已交付/已暂停/合计，数据来自当前未筛选台账；点击状态卡片可只看该状态。
- 保留阶段筛选条与合同拖拽识别、搜索、状态筛选、分页/加载/空态。
- 新增“列表/卡片”视图切换：列表为批量工作表，卡片展示编号、名称、客户、塔型、合同、状态、更新时间与详情/编辑/删除入口；卡片不伪造进度/里程碑，明确说明这些关系在项目详情中维护。
- 项目详情保持原有标签页与操作（附件/图纸/资料/BOM/板件/切割/组装），不改变数据逻辑。

### 11.6 生产工作区：设计 + 板件/切割/组装

- 设计工作台新增“生产执行流程”导航：00 设计工作台 / 01 板件清单 / 02 切割批次 / 03 组装核对；当前页高亮，点击跳转；注明“流程是导航示意，不自动判断生产阶段”。
- 板件清单、切割批次、组装核对继续使用既有 `ProductionFlow`（01/02/03）与项目选择器；流程状态以各页面真实数据为准。
- 设计工作台的参数/结构树/模型预览/建模任务/日志/落地路径不改业务逻辑，只加导航与视觉层。

### 11.7 验收与数据边界

- `npm run typecheck`、`npm run lint`、`npm run test -- --run`、`npm run build`、`npm run check:recovery`、`npm run smoke`、`npm run verify:build` 全部通过。
- Windows 实际启动：窗口缩放/125%/150%、滚动、弹窗、导入导出、备份恢复、深色/浅色/高对比度。
- 未修改 `src/main/**`、`src/preload/**`、`src/shared/channels.ts`、数据库迁移/Repository/Service/IPC；CSV 导出只读取渲染层现有 `filtered` 数据。
- 保留 `V1.17.2` 源码/备份作为回退基线；版本号统一为 `3.0.0`，界面显示与 package.json 同步。

### 11.8 全站 V3.0 设计层（3.0.0 交付）

V3.0 除了四个核心页面的结构改造，还建立了全站设计层，让剩余业务模块共用同一套视觉语言，但不改写各模块的业务结构和数据逻辑。

- **页面壳与标题**：`PageTemplate` 增加 `data-v3="page"` / `.v3-page-shell`，`PageHeader` 增加 `data-v3="page-header"` / `.v3-page-header`；短 accent 刻度、10px eyebrow、23px 标题、无标题发光。
- **面板与卡片**：`.card/.tech-panel/.ref-panel` 统一为分层金属蓝灰（`--surface-2` → `--surface-1`）、1px 细线、12px 圆角、弱内/外阴影；`.kpi-card` 去掉 `::after` 光晕，数字不发光。
- **按钮与标签**：`.btn/.btn-primary/.btn-danger/.btn-ghost` 统一 8px 圆角、主操作为冰川青实色、危险用红、幽灵操作透明；`.chip` 收紧到 10.5px/6px 圆角；语义色保留。
- **表格与工具条**：`.data-table` 表头 10.5px 大写/字母距、sticky、紧凑行高、数字等宽、选中行青色条款；吸顶工具条面板化但不渐变/不发光。
- **主题终局**：`index.css` 末尾的 `html[data-theme='dark']` 强基线（发光按钮、径向渐变面板、表头渐变）会覆盖全局层；`v3-industrial.css` 末尾用 `html[data-theme=...]` 同等/更高特异性 + `!important` 补齐深色/浅色/高对比度，确保主题切换后仍为 V3.0。
- **组件钩子**：`PageHeader/PageTemplate/MetricCard/Card/Badge/Button/DataTable/FilterBar` 增加 `data-v3` 属性，便于自动化/后续样式锚定；样式仍以语义 class + 主题 token 为主，不是只靠 data 属性。
- **覆盖范围**：29 个业务路由均经 `PageTemplate/PageHeader`；任务/日历/收件箱/通知/里程碑/供应商/齐套/需求/质量/售后/报表/助手/型号/归档/项目/资料/产品/工作区/设计/板件/切割/BOM/单台用料/库存/组装/帮助/设置均落到同一页面标题、面板、按钮、表格、KPI 与主题规则。各模块保留其业务特点（库存突出数量/出入库、质量突出检查/整改、资料突出文件/版本），不为了统一模板破坏流程。
- **验证**：29 个路由 DOM 探针无横向溢出；CSS 计算样式探针确认标题 23px/无发光、面板分层渐变/12px/弱阴影、按钮 `rgb(45,205,255)` 实色/深色文字/8px/600、表头 10.5px/sticky；33 张多分辨率截图 + 3 条台账导出回读正常；`npm run check` / `check:recovery` / `smoke` 通过；3.0.0 Windows NSIS 安装包已构建（`dist/KELDE-Setup-3.0.0.exe`，未代码签名）。