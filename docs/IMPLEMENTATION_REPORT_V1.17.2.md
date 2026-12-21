# KELDE V1.17.2 UI 改造实施记录

## 本次处理对象

- 源码：科尔德冷却设备技术平台 V1.17.2
- 设计依据：`科尔德KELDE_V1.17.0_高端工业科技强动效_UI执行指令_含界面参考图_V2.1`
- 改造范围：renderer 样式令牌与设计系统文档
- 业务保护：未修改 `src/main/**`、`src/preload/**`、`src/shared/channels.ts`、数据库迁移、Repository、IPC 契约、文件存储和备份恢复逻辑。

## 源码基线审查

V1.17.2 源码本身已经包含了方案中大部分 UI 基础设施，不需要重复造一套：
- `AppLayout.tsx` 已有 28 个导航入口、六个业务分组、当前路由高亮、侧栏折叠、全局搜索、真实任务/通知/备份/数据服务状态。
- 29 个主要业务页面已使用 `PageTemplate`，覆盖 Dashboard、List、Detail、Workflow 页面结构。
- 已有 `Button`、`IconButton`、`Card`、`MetricCard`、`PageHeader`、`DataTable`、`FilterBar`、`Dialog`、`Drawer`、`Toast`、`Skeleton`、`EmptyState`、`Progress`、`Stepper` 等公共组件。
- 已有 dark/light/contrast 三套主题、`AnimatedNumber`、启动品牌过渡、导航光轨、按钮扫光、卡片反馈、`prefers-reduced-motion` 和自定义减少动态效果开关。
- 首页已经使用 dashboard overview 与 workcenter API，刷新失败时保留上次有效数据；生产摘要按现有生产流程数据展示，不新增虚构设备在线或 OEE 指标。

## 本次实际修改

### 1. 深色主题颜色与 V2.1 参考方案精确对齐

修改 `src/renderer/src/styles/index.css` 根主题 RGB 令牌：
- 应用背景调整为 `#071522`
- 应用壳层调整为 `#0B1D2D`
- 侧栏调整为 `#091B2A`
- 主面板调整为 `#10283D`
- 浮层面板调整为 `#16364F`
- 同步微调输入底色、边界线与兼容别名，保持原有语义类名不变。

冰川青、电光蓝、AI 紫及状态色保持 V2.1 规定值；light/contrast 主题的变量映射不变。

### 2. 清理重复的系统减少动态效果规则

`index.css` 原本存在重复的 `prefers-reduced-motion` 全局规则。本次保留已有的完整规则（其中包含启动幕降级），删除文件末尾重复声明，避免重复维护同一策略。

### 3. 更新设计系统文档

修改 `docs/UI_DESIGN_SYSTEM.md`，明确深色主题 HEX/RGB 基准与对应 CSS 令牌，避免后续页面改造出现色值漂移。

## 文件变更清单

- `src/renderer/src/styles/index.css`
- `docs/UI_DESIGN_SYSTEM.md`
- `docs/IMPLEMENTATION_REPORT_V1.17.2.md`（本文件）

## 验证与限制

- 已完成源码结构静态检查：确认 28 个导航入口、29 个主要业务页面使用 `PageTemplate`。
- 尝试执行 `npm ci`，但依赖安装在当前执行环境中超时；离线安装进一步确认缺少缓存包（`zustand@4.5.7`）。因此当前环境没有可用的完整 `node_modules`。
- 由于依赖未能完整安装，`typecheck`、`lint`、`test`、`build`、`check:all` 无法在本环境可靠执行。不能将其标记为通过。
- 需要在 Windows 开发机解压后运行 `npm ci`，再依次执行 `npm run typecheck`、`npm run lint`、`npm test`、`npm run build`、`npm run check:all`。

## 回滚

如需回滚本次视觉调整，只需恢复 `src/renderer/src/styles/index.css` 中 `:root` 的深色令牌值，并恢复设计系统文档；没有涉及业务数据或数据库结构。
