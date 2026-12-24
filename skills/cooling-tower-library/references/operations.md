# 操作手册

坐标：`data/towers.json` 是唯一要改的文件。下面每一步都给出要写进去的形状，字段名照抄，别改名。

## 1. 新建塔型

用户说「新建一个塔型 XX」，做三件事：查重、建壳、按模板铺行。

1. 读 `data/towers.json`，把 `modelCode` 去空格、转小写，和现有塔型比一遍。撞了就停下，回一句「XX 已经存在，是接着改它还是另起一个配置名」。
2. 追加一条塔型，`materials` 先按模板铺齐（内置 19 项全铺，或按用户点名的那几项铺）：

```json
{
  "id": "tw_1798074600000",
  "modelCode": "CT-100",
  "configurationName": "标准配置",
  "towerQty": 1,
  "status": "draft",
  "note": "",
  "materials": [
    {
      "id": "m_1798074600001",
      "categoryKey": "panel",
      "category": "板件",
      "name": "",
      "spec": "",
      "unit": "件",
      "qtyPerTower": 1,
      "note": ""
    }
  ],
  "createdAt": "2026-12-24T09:00:00+08:00",
  "updatedAt": "2026-12-24T09:00:00+08:00"
}
```

3. `id` 用 `tw_` + 当前毫秒；材料行 `id` 用 `m_` + 毫秒 + 两位序号（`m_1798074600001`）。
4. 写回时同时把顶层 `updatedAt` 改成当前时间。
5. 只铺用户要的分类；用户没说要哪些，就铺全部内置 19 项，每行数量 1，等用户改。

## 2. 改单台数量

用户说「风机改成 3 台」：定位到该塔型里 `categoryKey: "fan"` 的行，改 `qtyPerTower`。

- 只改数字，不动 `unit`、`spec`、`note`。
- 单位是件/台/张这类整件单位却给了 1.5，别自动取整，回一句「单位是台，只能填整数，现在是 1.5」。
- 同一个分类有多行（比如两种规格的风机），先问是哪一行；用户说不清就给出行序号和规格让他挑。

## 3. 加一行材料

用户在某个分类下要加第二种规格：

```json
{
  "id": "m_1798074600020",
  "categoryKey": "spray-nozzle",
  "category": "喷淋头",
  "name": "铜喷嘴",
  "spec": "DN15",
  "unit": "个",
  "qtyPerTower": 12,
  "note": ""
}
```

追加到 `materials` 末尾。用户没说数量就填 1 并在回答里说明「数量先按 1 填，你改」。

## 4. 新增自定义分类

```json
{
  "key": "custom-jiaozhun",
  "label": "胶黏剂",
  "group": "自定义",
  "defaultUnit": "kg",
  "defaultQtyPerTower": 1,
  "builtin": false,
  "note": ""
}
```

追加到 `materialTemplates`。之后新加材料行就能选它。已有塔型不自动加行。

## 5. 删除

- 删材料行：整行从 `materials` 移除，回一句删了哪一行。
- 删自定义分类：先数 `towers[].materials[].categoryKey === key` 的引用，非 0 就拒绝并报出引用它的塔型型号。
- 删塔型：用户要点名型号，删前回一句「确认删掉 CT-100 及其 N 行材料」，等确认再动。

## 6. 导出给卡片界面看

`templates/tower-library.html` 是离线卡片页，数据走 localStorage。导出当前数据成 JSON 文件（就是 `data/towers.json` 本身），在页面里点「导入 JSON」选中即可看到卡片。

反向也通：页面里改完点「导出 JSON」，把内容写回 `data/towers.json`，两边字段完全一致，不需要转换。

## 7. 回答格式

改完这样回，别写流水账：

```text
CT-100 已更新：风机 2 → 3 台，喷淋头 24 → 26 个。
其余 17 行未动。文件：data/towers.json
```

## 8. 自检清单

- [ ] `modelCode` 没重复
- [ ] 每行有 `categoryKey` 且能在 `materialTemplates` 里找到
- [ ] `qtyPerTower` 非负，整件单位是整数
- [ ] 顶层和塔型 `updatedAt` 都是当前时间
- [ ] 删过的东西都是用户点名要删的

真跑脚本校验时用：

```bash
node -e "const d=require('./data/towers.json');const keys=new Set(d.materialTemplates.map(t=>t.key));for(const t of d.towers)for(const m of t.materials){if(!keys.has(m.categoryKey))throw new Error(t.modelCode+' 未知分类 '+m.categoryKey)};console.log('ok',d.towers.length,'塔型')"
```

在 skill 目录下执行；没跑过就不要在回答里说「已校验通过」。
