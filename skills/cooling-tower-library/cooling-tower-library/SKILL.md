---
name: cooling-tower-library
description: 冷却塔塔型采购清单与 CAD 图纸资料库的读写与维护。创建或查询塔型（型号）、维护采购清单（板件、风机、填料、冷却器、弯头、水泵、PVC板、各类管径、喷淋头、槽钢、电控柜、水箱、辅机等 19 项组件）、新增自定义组件分类、把塔型导出成卡片数据、管理 CAD 钣金排版图 DWG。用户提到塔型、型号、采购清单、单台用料、材料清单、资料库、CAD 图纸时使用。
---

# 冷却塔塔型采购清单

这是一个纯文件型资料库：采购清单数据是 `data/towers.json`，规则在 `references/`，卡片界面在 `templates/tower-library.html`（顶部「采购清单 / CAD 图纸」两个页签）。不需要数据库，AI 每次按本手册读取、修改、回写文件即可。

## 什么时候用

- 用户要新建塔型、填型号、维护某个型号的采购清单。
- 用户要改某行组件的规格、采购数量、单位或备注。
- 用户要新增自定义组件分类（内置 19 项之外）。
- 用户要录入「采购清单」Excel：让他在 `templates/tower-library.html` 点「导入 Excel」拖入，核对后保存；在 LCTERA 客户端里保存会自动写回 `data/towers.json` 并同步 `templates/data/towers-data.js`，浏览器或旧客户端仍可导出 JSON 后由 AI 写回。也可以由 AI 按 Excel 原表直接写 `data/towers.json`。
- 用户要看/换 CAD 钣金排版图：DWG 放 `templates/cad/`，跑 `node tools/sync-data.mjs` 生成 `templates/data/cad-drawings.js`。
- 用户要把 `data/towers.json` 发布同步到仓库。

只问「有哪些塔型」「某型号用了多少风机」这类查询，直接读 `data/towers.json` 回答，不要写文件。

## 动手前

1. 读 `data/towers.json`，确认现有塔型、型号是否重复、当前 `materialTemplates` 有哪些分类。
2. 需要动字段结构时，先读 `references/data-model.md`；需要分类清单和默认单位时读 `references/material-catalog.md`。
3. 具体的新建、改数量、加分类、导出步骤见 `references/operations.md`，照里面的示例写，不要自创字段名。

## 硬规则

- **数量字段是单台口径**：字段 `qtyPerTower`，基准 1 台。采购清单里「数量: N台」按 N 折回单台；现有 8 个塔型都是 1 台，原表采购数量就是字段值。界面列名显示「采购数量」。
- **改完数据必须同步页面**：每次写完 `data/towers.json`，在 skill 目录运行 `node tools/sync-data.mjs`，重新生成 `templates/data/towers-data.js`（和 `templates/data/cad-drawings.js`）。在 LCTERA 客户端里页面保存后会自动写回 `data/towers.json` 并同步生成 `templates/data/towers-data.js`；写前做结构校验、按文件哈希检测外部修改，冲突时不自动覆盖（由用户选覆盖文件或采用文件数据），写前备份旧文件到 `data/backups/`（保留最近 20 份），两个文件替换失败会回滚。浏览器或旧客户端里仍保存在本机 localStorage，有未导出修改时不会静默覆盖，可导出 JSON 交回 AI 写回。
- **型号唯一**：`modelCode` 去空格后不区分大小写比较，重复就拒绝写入并说明和哪个塔型冲突。
- **不要删别人的行**：用户没让删的组件行保持原样；改数量就只改数量。
- **写回过一次就算一致**：每次写入同步更新顶层 `updatedAt` 和该塔型的 `updatedAt`，`schemaVersion` 保持不变。
- **不编造**：用户没给的规格、单位、数量留空或留默认值，不要用行业经验替用户填成看似真实的数据。空单位照原表留空，不自动补模板默认单位。
- **CAD 文件**：DWG 放 `templates/cad/`，命名 `KBL-吨数-CAD钣金排版图.dwg`（闭式）/ `KEDK-吨数-CAD钣金排版图.dwg`（开塔）；`templates/data/cad-drawings.js` 由同步脚本生成，不手改；DWG 原件保持原样，不改写、不重新生成。

## 交付

- 回答里给出改动的塔型型号、动了哪几行、改动前后数量。
- 涉及文件的，给出文件相对路径（`data/towers.json`）。
- 用户要看界面时，提示双击打开 `templates/tower-library.html`，用顶部按钮切换「采购清单 / CAD 图纸」。