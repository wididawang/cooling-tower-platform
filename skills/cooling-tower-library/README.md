# 塔型资料库 Skill（cooling-tower-library）

纯文件型冷却塔塔型资料库技能：AI 读取 `SKILL.md` 后按手册对 `data/towers.json` 进行新建塔型、维护单台材料清单、增删自定义分类、导出卡片数据等操作。无数据库、无第三方依赖。

## 目录结构

```
cooling-tower-library/
  SKILL.md              技能入口：触发场景、硬规则、交付要求
  README.md             本文件：安装与配置
  references/
    data-model.md       字段结构（顶层 / 塔型 / 材料行 / 校验规则）
    material-catalog.md 内置 19 项材料分类、自定义分类规则、旧别名归一
    operations.md       新建 / 改数量 / 加行 / 删除 / 导出 / 自检命令
  data/
    towers.json         数据本体（schemaVersion 1；示例已移除，真实塔型从空库录入）
  templates/
    tower-library.html  离线卡片界面，浏览器双击直接打开
```

## 安装到 LimeA

1. 打开 LimeA 的「设置 → 技能」，导入本文件夹；或把整个 `cooling-tower-library` 文件夹放入用户技能目录。
2. 新开一个会话让技能目录重新扫描。
3. 对话里提到「塔型、型号、单台用料、材料清单、资料库」等关键词即会触发。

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

双击 `templates/tower-library.html` 在浏览器打开；点「导入 JSON」选择 `data/towers.json` 即可看到卡片。页面「导出 JSON」得到的文件与 `data/towers.json` 字段完全一致，可直接写回。

## 更新数据的工作流（本机）

1. 双击 `templates/tower-library.html`，在页面里新建塔型、录单台材料（首次打开是空库）。
2. 录完点「导出 JSON」，用下载的 towers.json 覆盖 `data/towers.json`。
3. 让 AI 发布，或在上级目录运行 `publish-skill.sh`：自动完成数据自检 → 同步进 `cooling-platform` 仓库 → 提交推送到 GitHub main → 重打 `dist/cooling-tower-library.zip`。

数据没发布前只存在浏览器 localStorage 里，换台电脑就没了；发布到仓库才是落袋为安。

## 已下载副本怎么拿到新参数

已安装到其他 AI 的副本不会自动弹更新。`SKILL.md` 内置了「开工先从 GitHub 拉最新 `data/towers.json`」的规则：支持联网的 AI 每次使用时会自动同步到最新参数；不联网的环境需要重新下载整个文件夹覆盖旧副本。

## 版本

- v1.1.0（2026-12-24）：移除示例塔型，数据以 GitHub main 为真源，接入「网页录入 → 发布 → 各副本拉取」工作流。
