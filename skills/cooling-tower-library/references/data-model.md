# 数据模型

`data/towers.json` 是唯一数据源，一个文件装全部塔型和材料模板。字段名和冷却塔平台项目 `features/engineering/types.ts` 对齐（`modelCode`、`category`、`spec`、`unit`、`qtyPerTower`、`note`），方便以后和平台互导。

## 顶层

```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-12-24T09:00:00+08:00",
  "materialTemplates": [],
  "towers": []
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `schemaVersion` | number | 当前固定 1，改结构才升 |
| `updatedAt` | string | 顶层最后写入时间，ISO 8601 带时区 |
| `materialTemplates` | array | 材料分类模板，内置 + 自定义 |
| `towers` | array | 塔型列表 |

## 材料分类模板 `materialTemplates[]`

```json
{
  "key": "fan",
  "label": "风机",
  "group": "风与水",
  "defaultUnit": "台",
  "defaultQtyPerTower": 1,
  "builtin": true,
  "note": ""
}
```

| 字段 | 说明 |
| --- | --- |
| `key` | 稳定标识，小写字母/数字/连字符，自定义分类用 `custom-` 开头 |
| `label` | 显示名，下拉里用它 |
| `group` | 分组：塔体结构 / 风与水 / 换热与管路 / 电气与配套 / 自定义 |
| `defaultUnit` | 新建材料行时的默认单位 |
| `defaultQtyPerTower` | 新建材料行时的默认单台数量，默认 1 |
| `builtin` | `true` 内置不可删，`false` 用户自定义 |
| `note` | 可选说明 |

## 塔型 `towers[]`

```json
{
  "id": "tw_1735000000000",
  "modelCode": "CT-示例-100",
  "configurationName": "标准配置",
  "towerQty": 1,
  "status": "draft",
  "note": "",
  "materials": [],
  "createdAt": "2026-12-24T09:00:00+08:00",
  "updatedAt": "2026-12-24T09:00:00+08:00"
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | `tw_` + 毫秒时间戳，创建后不变 |
| `modelCode` | string | **塔型型号**，必填，全库唯一（忽略大小写和首尾空格） |
| `configurationName` | string | 配置名，可空，同一型号下区分配置 |
| `towerQty` | number | 台数，默认 1，仅用于算总用量预览，不改材料行 |
| `status` | string | `draft` / `active` / `archived`，默认 `draft` |
| `note` | string | 备注，可空 |
| `materials` | array | 单台材料行，见下 |
| `createdAt` / `updatedAt` | string | ISO 8601 |

## 材料行 `materials[]`

```json
{
  "id": "m_1735000000001",
  "categoryKey": "fan",
  "category": "风机",
  "name": "",
  "spec": "风量 30000 m³/h",
  "unit": "台",
  "qtyPerTower": 2,
  "note": ""
}
```

| 字段 | 说明 |
| --- | --- |
| `id` | `m_` + 毫秒时间戳 + 两位序号，行内唯一 |
| `categoryKey` | 指向 `materialTemplates[].key`；自定义分类也走这里 |
| `category` | 分类显示名，冗余存一份，模板被改名时以 `categoryKey` 为准 |
| `name` | 名称，可空（分类已经说明是什么时留空） |
| `spec` | 规格/管径/材质等，可空 |
| `unit` | 单位，空则取模板 `defaultUnit` |
| `qtyPerTower` | **单台用量**，数字或 `null`（表示还没核）；不允许负数 |
| `note` | 备注，可空 |

## 数量与校验

- `qtyPerTower` 是单台用量，界面和回答里都要说清楚是「单台」。
- 件、张、台、个、套、只、根、块、组、副、把、片、支、座、扇、层、条 这些单位只收整数；米、kg、吨、m³、m² 允许小数。这条规则抄自平台 `shared/categories.ts` 的 `unitWantsWhole`，两边保持一致。
- 校验失败**不要自动改数**，把原因说出来让人定。
- 塔型至少要有 1 行材料才算填完；0 行可以保存，但标记为未完成。

## 排序

页面按 `materials` 数组顺序展示。新建行默认追加到末尾；分类模板按 `group` 再按 `materialTemplates` 原始顺序排列。

编辑面板里可调整顺序，保存后数组顺序即展示顺序：

- 自动排序：按 `materialTemplates` 的分类顺序分组，同一分类内按 `name` 拼音序聚拢（空名称排在该分类末尾），同名行相邻。
- 手动排序：行首 `⋮⋮` 手柄拖拽到目标位置，落点有上下指示线；只改数组位置，不改行内容。
