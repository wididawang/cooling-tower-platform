---
name: cooling-tower-library
description: 冷却塔塔型采购清单与 CAD 图纸资料库的只读查询。数据库是唯一权威源，本 Skill 是数据库的导出只读视图：查询塔型（型号）采购清单（板件、风机、填料、冷却器、弯头、水泵、PVC板、各类管径、喷淋头、槽钢、电控柜、水箱、辅机等 19 项组件）、单台用料、CAD 钣金排版图 DWG。用户提到塔型、型号、采购清单、单台用料、材料清单、资料库、CAD 图纸时使用；要改数据时引导走 LCTERA 客户端或待审核通道，不直接改本 Skill。
---

# 冷却塔塔型采购清单（只读导出视图）

**定位（2026-12-26 裁决）**：LCTERA 数据库是唯一权威源，本 Skill 是数据库的**导出只读视图**，供人和 AI 查询、引用。采购清单数据是 `data/towers.json`（导出快照），规则在 `references/`，卡片界面在 `templates/tower-library.html`（顶部「采购清单 / CAD 图纸」两个页签，只读）。

**配置层已删除**：资料归型号级，不再有配置（`configurationName` 字段已去除，同一型号只有一份用料卡）。看到旧资料里的配置名（如「单排24根」），只当历史备注，不新建配置。

## 什么时候用

- 查询：有哪些塔型、某型号用了多少风机、某型号采购清单明细——直接读 `data/towers.json` 回答，不写文件。回答时注明这是导出快照、数据更新时间（顶层 `updatedAt`），与数据库不一致时以数据库为准。
- 看 CAD 图纸：`templates/cad/` 里的 DWG，或页面「CAD 图纸」页签。
- 用户要改数据（新建塔型、改规格/数量/单位/备注、加分类、导入 Excel）：**不要直接改 `data/towers.json`**。引导走下面「数据变更通道」。

## 数据变更通道（写回已冻结）

- LCTERA 客户端里 Skill 页面保存写回已冻结（主进程拒绝 save），页面为只读；不要试图绕过。
- 正式改数据：在 LCTERA 客户端里改（数据库），再由导出流程刷新本 Skill 快照并跑 `node tools/sync-data.mjs` 同步页面数据。
- AI/豆包整理的新资料：只产**待审核数据**，不直接进权威源、不直接写本 Skill。审核（抽查 + 差异报告 + Joseph 拍板）通过后才入库，再导出刷新快照。
- 豆包整理硬纪律：数量折回单台口径；不猜数（没给的规格/单位/数量留空）；每条带来源；冲突上报不自行裁决；原件不改；只放待审核目录。

## 硬规则（查询与整理都适用）

- **数量字段是单台口径**：字段 `qtyPerTower`，基准 1 台。采购清单里「数量: N台」按 N 折回单台；界面列名显示「采购数量」。
- **型号唯一**：`modelCode` 去空格后不区分大小写比较；资料归型号级，无配置层。
- **不要删别人的行**：整理/审核时用户没让删的组件行保持原样；改数量就只改数量。
- **不编造**：用户没给的规格、单位、数量留空或留默认值，不要用行业经验填成看似真实的数据。空单位照原表留空，不自动补模板默认单位。
- **CAD 文件**：DWG 放 `templates/cad/`，命名 `KBL-吨数-CAD钣金排版图.dwg`（闭式）/ `KEDK-吨数-CAD钣金排版图.dwg`（开塔）；`templates/data/cad-drawings.js` 由同步脚本生成，不手改；DWG 原件保持原样，不改写、不重新生成。
- **快照同步**：导出刷新 `data/towers.json` 后，在 skill 目录运行 `node tools/sync-data.mjs` 重新生成 `templates/data/towers-data.js`（和 `templates/data/cad-drawings.js`），并更新顶层 `updatedAt`；`schemaVersion` 保持不变。

## 动手前（查询时）

1. 读 `data/towers.json`，确认现有塔型与 `materialTemplates` 分类。
2. 字段结构见 `references/data-model.md`；分类清单和默认单位见 `references/material-catalog.md`；操作约定见 `references/operations.md`。

## 交付

- 查询回答给出型号、相关行、数量，并注明快照更新时间。
- 涉及文件的，给出文件相对路径（`data/towers.json`）。
- 用户要看界面时，提示打开 `templates/tower-library.html`（只读），用顶部按钮切换「采购清单 / CAD 图纸」；要改数据请去 LCTERA 客户端或走待审核通道。
