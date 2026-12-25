# 冷却塔资料库 Skill（cooling-tower-library）

纯文件型冷却塔资料库技能：AI 读取 `SKILL.md` 后按手册维护 `data/towers.json` 的塔型采购清单（8 个塔型、19 个组件分类）、增删自定义分类；离线页面 `templates/tower-library.html` 顶部可在「采购清单 / CAD 图纸」两个页签之间切换，打开自动读取最新数据，不用手动导入 JSON；在 LCTERA 客户端里保存后自动写回 Skill 文件（`data/towers.json` + `templates/data/towers-data.js`，写前校验、哈希冲突保护、备份与回滚）；浏览器或旧客户端保留本机编辑与导出 JSON 兜底；`templates/cad/` 放 CAD 钣金排版图 DWG。无数据库、无第三方依赖。

> 本目录是独立开发副本（`cooling-platform-技能页改造\skills\cooling-tower-library`），Electron 的 `lctera-skill://` 只读取这里的 `templates`。

## 目录结构

```
cooling-tower-library/
  SKILL.md              技能入口：触发场景、硬规则、交付要求
  README.md             本文件：安装与配置
  references/
    data-model.md       字段结构（顶层 / 塔型 / 采购清单行 / 校验规则）
    material-catalog.md 内置 19 项组件分类、自定义分类规则、旧别名归一
    operations.md       新建 / 改数量 / 加行 / 删除 / 导出 / 自检命令
  data/
    towers.json         数据本体（采购清单，schemaVersion 1）
  templates/
    tower-library.html  离线卡片界面（「采购清单 / CAD 图纸」切换）
    cad/                10 张 CAD 钣金排版图 DWG 原文件
    data/
      towers-data.js    自动生成：页面内嵌数据（打开页面自动读，不用手动导入 JSON）
      cad-drawings.js   自动生成：CAD 图纸清单（按 templates/cad/ 实际文件生成，带绝对路径）
    excel-import.js     采购清单 / 单台用料 Excel 解析（纯函数，界面和回归测试共用）
    vendor/
      xlsx.full.min.js  SheetJS 0.20.3 离线解析库
  tools/
    sync-data.mjs       同步派生数据：data/towers.json → templates/data/towers-data.js；templates/cad/*.dwg → templates/data/cad-drawings.js
```

> 派生数据必须放在 `templates/data/` 下：Electron 的 `lctera-skill://` 只映射 `templates` 一个目录，放 `../data/` 会 404。

## 安装到 LimeA

1. 打开 LimeA 的「设置 → 技能」，导入本文件夹；或把整个 `cooling-tower-library` 文件夹放入用户技能目录。
2. 新开一个会话让技能目录重新扫描。
3. 对话里提到「塔型、型号、采购清单、单台用料、材料清单、资料库、CAD 图纸」等关键词即会触发。

## 安装到其他支持 SKILL.md 的 AI Agent

1. 把整个 `cooling-tower-library` 文件夹复制进目标 Agent 的技能目录（常见名称为 `skills/` 或 `.claude/skills/` 等，以该 Agent 文档为准）。
2. 确认该 Agent 能读到 `SKILL.md` 的 frontmatter（`name` + `description`），description 即路由文本。
3. 无需安装依赖、无需初始化数据库；`references/` 与 `data/` 随文件夹一起走。

## 安装到不支持技能机制的 AI

把 `SKILL.md` 与 `references/*.md` 作为系统提示词或知识文件直接加载，让 AI 按 `operations.md` 的约定读写 `data/towers.json` 即可；字段名与校验规则以 `references/data-model.md` 为准。

## 验证安装

在技能目录 `cooling-tower-library/` 下执行：

```bash
node -e "const d=require('./data/towers.json');const keys=new Set(d.materialTemplates.map(t=>t.key));for(const t of d.towers)for(const m of t.materials){if(!keys.has(m.categoryKey))throw new Error(t.modelCode+' 未知分类 '+m.categoryKey)};console.log('ok',d.towers.length,'塔型')"
```

输出 `ok N 塔型` 即数据完整、引用一致。没有 node 时可跳过：纯手工检查 JSON 可解析、每行 `categoryKey` 都在 `materialTemplates` 中即可。

## 界面预览

双击 `templates/tower-library.html` 在浏览器打开，默认是「采购清单」页签：页面自动读取 `templates/data/towers-data.js`（由 `data/towers.json` 生成），**不用再点「导入 JSON」**。顶部切到「CAD 图纸」页签看 `templates/cad/` 里的 10 张 DWG 卡片（型号、闭式/开塔、格式/大小/更新时间、打开图纸、复制路径）。

**数据同步与保护（不静默覆盖）**：

- 在 **LCTERA 客户端**里：新建/编辑/删除塔型、分类修改、复制、导入 Excel、恢复备份后，页面保存本地状态并经宿主桥接交给主进程自动写回 Skill：
  - `data/towers.json`（唯一数据源）与 `templates/data/towers-data.js`（页面内嵌数据）成对更新；
  - 写前校验数据结构，按 `data/towers.json` 的 SHA-256 基线检测外部修改；
  - 写前把旧 `data/towers.json` 备份到 `data/backups/`（保留最近 20 份）；
  - 两个文件先写临时文件并回读校验，再依次替换；第二个文件替换失败会回滚第一个文件；回滚失败时页面会明确显示两个文件各自状态；
  - 页面底部实时显示「同步中 / 已同步（时间）/ 同步失败（原因 + 重试）」。
- **外部修改冲突**：`data/towers.json` 被外部改过时不自动覆盖，弹窗让用户选「用本机修改覆盖文件」或「采用 Skill 文件数据」（采用前先校验文件数据有效）；两种选择前都会把本机状态自动存进「本机备份」。
- **旧客户端或浏览器直接打开**：修改保存在本机 localStorage，标记「有未导出的修改」，点「导出 JSON」后可交回 AI 写回 `data/towers.json` 并 `node tools/sync-data.mjs`；内嵌数据更新时保持不静默覆盖（无未导出修改自动更新前先备份，有未导出修改弹窗让用户选）。
- 页面底部「本机备份」可查看、下载、恢复最近 3 份本机自动备份；旧版页面只存了 localStorage 没存标记的，按「有未导出修改」保守处理。

## CAD 图纸界面

- `templates/cad/` 放 DWG 原文件（保持原样，不改写、不重新生成），命名 `KBL-吨数-CAD钣金排版图.dwg`（闭式）/ `KEDK-吨数-CAD钣金排版图.dwg`（开塔）。
- 放好/换完文件后运行 `node tools/sync-data.mjs` 生成 `templates/data/cad-drawings.js`（含绝对路径），页面「CAD 图纸」页签自动出卡片。
- 浏览器不能预览 DWG：「打开图纸」交给系统默认程序；「复制路径」把绝对路径复制到剪贴板，粘进 CAD 打开；复制失败时页面内弹出可复制的文本框（不用 `window.prompt`）。
- Electron 客户端（`lctera-skill://`）：点「打开图纸」→ 技能页 `postMessage` 给父页面 → 父页面校验来源是 `lctera-skill://tower-library` 的 iframe → 调 `app.openSkillCadFile` → 主进程只允许 `templates/cad/` 下的 `.dwg` 真实文件 → `shell.openPath` 用系统默认 CAD 打开；任何一步不通过都只提示失败，不降级执行。

## 导入 Excel

点工具栏「导入 Excel」，把 Excel 拖进弹窗（或直接拖到页面上）。两套表头都能读：

1. **单台用料表**：第 1 行标题 `型号 单台用料`（结尾括号里的内容当配置名，如 `KBL-500T（6组冷却器）` → 型号 `KBL-500T`、配置名 `6组冷却器`）；第 2 行表头 `分类 / 规格 / 单台数量 / 单位 / 备注`（有「名称」列也会读）。
2. **采购清单 / 订单配置表**：表头 `序号 / 组件名称 / 型号规格 / 采购数量 / 单位 / 备注`，表头上方有 `型号：`、`数量: N台`。合并单元格（组件名称、备注）会先铺到每个子行；`冷却器（单排22根）` 这类括号后缀自动去掉再匹配分类；`数量: N台` 时采购数量按 N 折回单台用量，除不尽算问题行；`下单日期` 行自动跳过。

通用规则：

- 自动跳过「单台合计 / 小计 / 总计」行、空行和「下单日期」行，跳过的行会列出来。
- 分类名要在 `materialTemplates` 里；不认识的会列出来让你选：跳过 / 归到已有分类 / 新建自定义分类。
- 数量只收纯数字；空数量照空导入并在摘要里提示（不拦截），带文字、负数、整件单位给小数标成问题行不导入。
- 解析完先出摘要，确认后填进「新建塔型」面板，你在面板里核对修改、点「保存塔型」才落数据。
- 拷给别的电脑时整个 skill 文件夹一起拷（页面要读 `templates/data/towers-data.js`、`templates/data/cad-drawings.js` 和 `templates/cad/`；`excel-import.js`、`vendor/xlsx.full.min.js` 用于 Excel 导入）。

## 更新数据的工作流（本机）

1. 改 `data/towers.json`（AI 按 `references/operations.md` 写入）。
2. 在 skill 目录运行 `node tools/sync-data.mjs`：重新生成 `templates/data/towers-data.js`、`templates/data/cad-drawings.js`，并校验 towers.json 能解析。
3. 双击 `templates/tower-library.html`（或在 Electron 客户端「工程资料库」页）自动就是最新数据，不用导入 JSON。
4. 在 LCTERA 客户端页面里改完：保存即自动写回 `data/towers.json` 与 `templates/data/towers-data.js`，无需再手动导出；浏览器或旧客户端仍是「导出 JSON」→ 覆盖 `data/towers.json` → 跑 `node tools/sync-data.mjs`。
5. 本目录是独立开发副本，发布需按发布流程确认（构建安装包、推送 GitHub、更新正式 skill 与 client）。

## 已下载副本怎么拿到新参数

已安装到其他 AI 的副本不会自动弹更新。`SKILL.md` 内置了「开工先从 GitHub 拉最新 `data/towers.json`」的规则：支持联网的 AI 每次使用时会自动同步到最新参数；不联网的环境需要重新下载整个文件夹覆盖旧副本。

## 版本

- v1.5.0（2026-12-25）：LCTERA 客户端自动写回——页面保存（新建/编辑/删除/分类/复制/Excel 导入/备份恢复）后经宿主桥接与主进程 IPC 写回 `data/towers.json` 并同步 `templates/data/towers-data.js`；写前结构校验、文件哈希外部修改冲突保护（覆盖文件 / 采用文件数据）、旧文件备份到 `data/backups/`（保留 20 份）、双文件失败回滚与状态提示；旧客户端/浏览器保留本机编辑与导出 JSON 兜底。
- v1.4.1（2026-12-25）：独立副本改造——派生数据挪到 `templates/data/`（适配 `lctera-skill://` 只映射 templates）；本机修改未导出检测 + 覆盖前自动备份 + 冲突弹窗确认 + 本机备份可恢复/下载；Electron 下 CAD 安全打开（父页面校验 + 主进程 `templates/cad/*.dwg` 白名单 + `shell.openPath`），复制路径用真实绝对路径并移除 `window.prompt`。
- v1.4.0（2026-12-25）：界面改为「采购清单」并按桌面 `塔型采购清单总表` 8 份 Excel 原表重录 8 个塔型；新增「CAD 图纸」页签（`templates/cad/` 10 张 DWG 卡片，打开图纸/复制路径）；新增 `towers-data.js`、`cad-drawings.js` 与 `tools/sync-data.mjs`，页面打开自动载入最新数据，去掉「导入 JSON」按钮。
- v1.3.0（2026-12-24）：导入 Excel 同时支持「采购清单 / 订单配置表」格式（组件名称 / 型号规格 / 采购数量，合并单元格铺平，按 `数量: N台` 折回单台用量）；空数量照空导入并提示。
- v1.2.1（2026-12-24）：编辑面板「规格」「备注」列改为自动换行、行高随内容撑开，长文本完整显示；表格改固定列宽。
- v1.2.0（2026-12-24）：新增「导入 Excel」，单台用料表拖入后自动识别型号、配置名和材料行，核对后填入新建塔型面板；附 SheetJS 离线解析库与回归测试。
- v1.1.0（2026-12-24）：移除示例塔型，数据以 GitHub main 为真源，接入「网页录入 → 发布 → 各副本拉取」工作流。
