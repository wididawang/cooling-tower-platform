/* 自动生成，不要手改：源文件 data/towers.json，改完运行 node tools/sync-data.mjs */
window.TOWER_LIBRARY_DATA = {
  "schemaVersion": 1,
  "updatedAt": "2026-12-25T12:21:30+08:00",
  "materialTemplates": [
    {
      "key": "panel",
      "label": "板件",
      "group": "塔体结构",
      "defaultUnit": "件",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "fan",
      "label": "风机",
      "group": "风与水",
      "defaultUnit": "台",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "fill",
      "label": "填料",
      "group": "风与水",
      "defaultUnit": "件",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "cooler",
      "label": "冷却器",
      "group": "换热与管路",
      "defaultUnit": "台",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "elbow",
      "label": "弯头",
      "group": "换热与管路",
      "defaultUnit": "件",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "spray-pump",
      "label": "喷淋水泵",
      "group": "风与水",
      "defaultUnit": "台",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "circ-pump",
      "label": "循环水泵",
      "group": "风与水",
      "defaultUnit": "台",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "pvc-board",
      "label": "PVC板",
      "group": "塔体结构",
      "defaultUnit": "张",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "cooler-main-pipe",
      "label": "冷却器进出总管径",
      "group": "换热与管路",
      "defaultUnit": "米",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "cooler-header-pipe",
      "label": "冷却器分汇水管",
      "group": "换热与管路",
      "defaultUnit": "米",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "spray-conn-main",
      "label": "喷淋连接总管",
      "group": "换热与管路",
      "defaultUnit": "米",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "spray-conn-branch",
      "label": "喷淋连接分管",
      "group": "换热与管路",
      "defaultUnit": "米",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "spray-main",
      "label": "喷淋总管",
      "group": "换热与管路",
      "defaultUnit": "米",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "spray-branch",
      "label": "喷淋分管",
      "group": "换热与管路",
      "defaultUnit": "米",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "spray-nozzle",
      "label": "喷淋头",
      "group": "风与水",
      "defaultUnit": "个",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "channel-steel",
      "label": "底部槽钢",
      "group": "塔体结构",
      "defaultUnit": "米",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "control-cabinet",
      "label": "电控柜",
      "group": "电气与配套",
      "defaultUnit": "台",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "water-tank",
      "label": "水箱",
      "group": "电气与配套",
      "defaultUnit": "个",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    },
    {
      "key": "aux",
      "label": "辅机",
      "group": "电气与配套",
      "defaultUnit": "套",
      "defaultQtyPerTower": 1,
      "builtin": true,
      "note": ""
    }
  ],
  "towers": [
    {
      "id": "tw_1798171858222",
      "modelCode": "KBL-100T",
      "configurationName": "",
      "towerQty": 1,
      "status": "draft",
      "note": "",
      "materials": [
        {
          "id": "m_179817249053101",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2800*1220*1",
          "unit": "张",
          "qtyPerTower": 2,
          "note": "304"
        },
        {
          "id": "m_179817249053102",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "3000*1220*1.8",
          "unit": "张",
          "qtyPerTower": 12,
          "note": "304"
        },
        {
          "id": "m_179817249053103",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2200*1220*1.8",
          "unit": "张",
          "qtyPerTower": 8,
          "note": "304"
        },
        {
          "id": "m_179817249053104",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "3100*1220*1.8",
          "unit": "张",
          "qtyPerTower": 1,
          "note": "304"
        },
        {
          "id": "m_179817249053105",
          "categoryKey": "fan",
          "category": "风机",
          "name": "",
          "spec": "8# 2.2kw",
          "unit": "台",
          "qtyPerTower": 2,
          "note": "三防铝合金风机"
        },
        {
          "id": "m_179817249053106",
          "categoryKey": "fill",
          "category": "填料",
          "name": "",
          "spec": "915*1030",
          "unit": "张",
          "qtyPerTower": 160,
          "note": "A/B面各80张"
        },
        {
          "id": "m_179817249053107",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ19*2550*0.6",
          "unit": "支",
          "qtyPerTower": 156,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053108",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ19*2430*0.6",
          "unit": "支",
          "qtyPerTower": 156,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053109",
          "categoryKey": "elbow",
          "category": "弯头",
          "name": "",
          "spec": "Φ19*60*0.6",
          "unit": "个",
          "qtyPerTower": 234,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053110",
          "categoryKey": "spray-pump",
          "category": "喷淋水泵",
          "name": "",
          "spec": "1.1kw，58mm³/h，4.5m",
          "unit": "台",
          "qtyPerTower": 1,
          "note": ""
        },
        {
          "id": "m_179817249053111",
          "categoryKey": "circ-pump",
          "category": "循环水泵",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053112",
          "categoryKey": "pvc-board",
          "category": "PVC板",
          "name": "",
          "spec": "1035*278mm",
          "unit": "张",
          "qtyPerTower": 6,
          "note": ""
        },
        {
          "id": "m_179817249053113",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "DN125不锈钢管（厚度4mm）",
          "unit": "根",
          "qtyPerTower": null,
          "note": "制做2支，单支管长750mm，总长1.5米"
        },
        {
          "id": "m_179817249053114",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "DN125不锈钢法兰（8孔）",
          "unit": "片",
          "qtyPerTower": 2,
          "note": ""
        },
        {
          "id": "m_179817249053115",
          "categoryKey": "cooler-header-pipe",
          "category": "冷却器分汇水管",
          "name": "",
          "spec": "DN80不锈钢管（厚度4mm）",
          "unit": "根",
          "qtyPerTower": null,
          "note": "制做6支，单支管长980mm+350mm，总长7.98米"
        },
        {
          "id": "m_179817249053116",
          "categoryKey": "spray-conn-main",
          "category": "喷淋连接总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053117",
          "categoryKey": "spray-conn-branch",
          "category": "喷淋连接分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053118",
          "categoryKey": "spray-main",
          "category": "喷淋总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053119",
          "categoryKey": "spray-branch",
          "category": "喷淋分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053120",
          "categoryKey": "spray-nozzle",
          "category": "喷淋头",
          "name": "",
          "spec": "",
          "unit": "个",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053121",
          "categoryKey": "channel-steel",
          "category": "底部槽钢",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053122",
          "categoryKey": "control-cabinet",
          "category": "电控柜",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053123",
          "categoryKey": "water-tank",
          "category": "水箱",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": null,
          "note": "规格：\n材质："
        },
        {
          "id": "m_179817249053124",
          "categoryKey": "aux",
          "category": "辅机",
          "name": "",
          "spec": "",
          "unit": "",
          "qtyPerTower": null,
          "note": ""
        }
      ],
      "createdAt": "2026-12-25T12:10:57+08:00",
      "updatedAt": "2026-12-25T12:21:30+08:00"
    },
    {
      "id": "tw_1798171858223",
      "modelCode": "KBL-200T",
      "configurationName": "",
      "towerQty": 1,
      "status": "draft",
      "note": "原表型号：KBL-3#(200T)",
      "materials": [
        {
          "id": "m_179817249053201",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2000*1250*1.8",
          "unit": "张",
          "qtyPerTower": 22,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053202",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2400*1250*1.8",
          "unit": "张",
          "qtyPerTower": 13,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053203",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2800*1250*0.8",
          "unit": "张",
          "qtyPerTower": 3,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053204",
          "categoryKey": "fan",
          "category": "风机",
          "name": "",
          "spec": "10# 3kw",
          "unit": "台",
          "qtyPerTower": 3,
          "note": "三防铝合金风机"
        },
        {
          "id": "m_179817249053205",
          "categoryKey": "fill",
          "category": "填料",
          "name": "",
          "spec": "915*1442",
          "unit": "张",
          "qtyPerTower": 200,
          "note": "A/B面各100"
        },
        {
          "id": "m_179817249053206",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ22*3450*0.6",
          "unit": "支",
          "qtyPerTower": 168,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053207",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ22*3350*0.6",
          "unit": "支",
          "qtyPerTower": 168,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053208",
          "categoryKey": "elbow",
          "category": "弯头",
          "name": "",
          "spec": "Φ22*60*0.6",
          "unit": "个",
          "qtyPerTower": 252,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053209",
          "categoryKey": "spray-pump",
          "category": "喷淋水泵",
          "name": "",
          "spec": "4kw，89mm³/h，10m",
          "unit": "台",
          "qtyPerTower": 1,
          "note": ""
        },
        {
          "id": "m_179817249053210",
          "categoryKey": "circ-pump",
          "category": "循环水泵",
          "name": "",
          "spec": "15kw，100mm³/h,32m",
          "unit": "台",
          "qtyPerTower": 3,
          "note": ""
        },
        {
          "id": "m_179817249053211",
          "categoryKey": "pvc-board",
          "category": "PVC板",
          "name": "",
          "spec": "1080*293mm",
          "unit": "张",
          "qtyPerTower": 9,
          "note": ""
        },
        {
          "id": "m_179817249053212",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053213",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "",
          "unit": "片",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053214",
          "categoryKey": "cooler-header-pipe",
          "category": "冷却器分汇水管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053215",
          "categoryKey": "spray-conn-main",
          "category": "喷淋连接总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053216",
          "categoryKey": "spray-conn-branch",
          "category": "喷淋连接分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053217",
          "categoryKey": "spray-main",
          "category": "喷淋总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053218",
          "categoryKey": "spray-branch",
          "category": "喷淋分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053219",
          "categoryKey": "spray-nozzle",
          "category": "喷淋头",
          "name": "",
          "spec": "",
          "unit": "个",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053220",
          "categoryKey": "channel-steel",
          "category": "底部槽钢",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053221",
          "categoryKey": "control-cabinet",
          "category": "电控柜",
          "name": "",
          "spec": "西门子PLC控制\n元器件施耐德",
          "unit": "台",
          "qtyPerTower": 1,
          "note": ""
        },
        {
          "id": "m_179817249053222",
          "categoryKey": "water-tank",
          "category": "水箱",
          "name": "",
          "spec": "2T",
          "unit": "台",
          "qtyPerTower": 1,
          "note": "规格：2T\n材质：304不锈钢\n除顶板外，其余板厚均为2.0mm，水箱上配置低液位、超低液位报警输出"
        },
        {
          "id": "m_179817249053223",
          "categoryKey": "aux",
          "category": "辅机",
          "name": "",
          "spec": "",
          "unit": "",
          "qtyPerTower": null,
          "note": ""
        }
      ],
      "createdAt": "2026-12-25T12:10:57+08:00",
      "updatedAt": "2026-12-25T12:21:30+08:00"
    },
    {
      "id": "tw_1798080750000",
      "modelCode": "KBL-250T",
      "configurationName": "单排24根",
      "towerQty": 1,
      "status": "draft",
      "note": "",
      "materials": [
        {
          "id": "m_179817249053301",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2400*1250*1.8",
          "unit": "张",
          "qtyPerTower": 37,
          "note": "镀铝锌板"
        },
        {
          "id": "m_179817249053302",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2800*1250*1",
          "unit": "张",
          "qtyPerTower": 3,
          "note": "镀铝锌板"
        },
        {
          "id": "m_179817249053303",
          "categoryKey": "fan",
          "category": "风机",
          "name": "",
          "spec": "11# 3kw",
          "unit": "台",
          "qtyPerTower": 3,
          "note": "三防铝合金风机"
        },
        {
          "id": "m_179817249053304",
          "categoryKey": "fill",
          "category": "填料",
          "name": "",
          "spec": "915*1442",
          "unit": "张",
          "qtyPerTower": 230,
          "note": "A/B面各115张。"
        },
        {
          "id": "m_179817249053305",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ22*3950*0.6",
          "unit": "支",
          "qtyPerTower": 144,
          "note": "304"
        },
        {
          "id": "m_179817249053306",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ22*4050*0.6",
          "unit": "支",
          "qtyPerTower": 144,
          "note": "304"
        },
        {
          "id": "m_179817249053307",
          "categoryKey": "elbow",
          "category": "弯头",
          "name": "",
          "spec": "Φ22*60*0.6",
          "unit": "个",
          "qtyPerTower": 216,
          "note": "304"
        },
        {
          "id": "m_179817249053308",
          "categoryKey": "spray-pump",
          "category": "喷淋水泵",
          "name": "",
          "spec": "P=5.5kw,Q=100m³/h,H=12.5m",
          "unit": "台",
          "qtyPerTower": 1,
          "note": ""
        },
        {
          "id": "m_179817249053309",
          "categoryKey": "circ-pump",
          "category": "循环水泵",
          "name": "",
          "spec": "P=22kw,Q=138m³/h,H=37m",
          "unit": "台",
          "qtyPerTower": 3,
          "note": ""
        },
        {
          "id": "m_179817249053310",
          "categoryKey": "pvc-board",
          "category": "PVC板",
          "name": "",
          "spec": "1040*300mm",
          "unit": "张",
          "qtyPerTower": 9,
          "note": ""
        },
        {
          "id": "m_179817249053311",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "DN200不锈钢管（厚度4.5mm）",
          "unit": "根",
          "qtyPerTower": null,
          "note": "制做2支，单支管长860mm，总长1.72米"
        },
        {
          "id": "m_179817249053312",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "DN200不锈钢法兰（8孔）",
          "unit": "片",
          "qtyPerTower": 2,
          "note": ""
        },
        {
          "id": "m_179817249053313",
          "categoryKey": "cooler-header-pipe",
          "category": "冷却器分汇水管",
          "name": "",
          "spec": "DN100不锈钢管（厚度4mm）",
          "unit": "根",
          "qtyPerTower": null,
          "note": "制做6支，单支管长990mm+350mm，总长8.04米"
        },
        {
          "id": "m_179817249053314",
          "categoryKey": "spray-conn-main",
          "category": "喷淋连接总管",
          "name": "",
          "spec": "DN100铁管",
          "unit": "根",
          "qtyPerTower": null,
          "note": "制做1支，单支管长910mm+130mm，总长1.04米\n配1个DN100铁法兰(8孔)"
        },
        {
          "id": "m_179817249053315",
          "categoryKey": "spray-conn-branch",
          "category": "喷淋连接分管",
          "name": "",
          "spec": "DN80铁管",
          "unit": "根",
          "qtyPerTower": null,
          "note": "制做2支，单支管长85mm，总长170mm\n配2个DN80铁法兰(8孔)"
        },
        {
          "id": "m_179817249053316",
          "categoryKey": "spray-main",
          "category": "喷淋总管",
          "name": "",
          "spec": "DN100PVC管",
          "unit": "根",
          "qtyPerTower": null,
          "note": "制做2支，单支管长1.5米，总长3米\n配3个DN100PVC90°弯头"
        },
        {
          "id": "m_179817249053317",
          "categoryKey": "spray-branch",
          "category": "喷淋分管",
          "name": "",
          "spec": "DN80PVC管",
          "unit": "根",
          "qtyPerTower": null,
          "note": "制做2支，单支管长4米，总长8米\n已减去库存8米\n配2个DN80PVC法兰"
        },
        {
          "id": "m_179817249053318",
          "categoryKey": "spray-nozzle",
          "category": "喷淋头",
          "name": "",
          "spec": "",
          "unit": "个",
          "qtyPerTower": 60,
          "note": ""
        },
        {
          "id": "m_179817249053319",
          "categoryKey": "channel-steel",
          "category": "底部槽钢",
          "name": "",
          "spec": "12#（常规规格）",
          "unit": "根",
          "qtyPerTower": 5,
          "note": "27.33米"
        },
        {
          "id": "m_179817249053320",
          "categoryKey": "control-cabinet",
          "category": "电控柜",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": 1,
          "note": ""
        },
        {
          "id": "m_179817249053321",
          "categoryKey": "water-tank",
          "category": "水箱",
          "name": "",
          "spec": "3T",
          "unit": "台",
          "qtyPerTower": 1,
          "note": "规格：长宽高：2*1*1.5m，304材质"
        },
        {
          "id": "m_179817249053322",
          "categoryKey": "aux",
          "category": "辅机",
          "name": "",
          "spec": "暂定",
          "unit": "",
          "qtyPerTower": null,
          "note": ""
        }
      ],
      "createdAt": "2026-12-24T10:53:00+08:00",
      "updatedAt": "2026-12-25T12:21:30+08:00"
    },
    {
      "id": "tw_1798171858224",
      "modelCode": "KBL-300T",
      "configurationName": "",
      "towerQty": 1,
      "status": "draft",
      "note": "",
      "materials": [
        {
          "id": "m_179817249053401",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2400*1250*1.8",
          "unit": "张",
          "qtyPerTower": 11,
          "note": "304"
        },
        {
          "id": "m_179817249053402",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2600*1220*1",
          "unit": "张",
          "qtyPerTower": 5,
          "note": "304"
        },
        {
          "id": "m_179817249053403",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2800*1250*1.8",
          "unit": "张",
          "qtyPerTower": 24,
          "note": "304"
        },
        {
          "id": "m_179817249053404",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "3000*1250*1.8",
          "unit": "张",
          "qtyPerTower": 3,
          "note": "304"
        },
        {
          "id": "m_179817249053405",
          "categoryKey": "fan",
          "category": "风机",
          "name": "",
          "spec": "11# 3kw",
          "unit": "台",
          "qtyPerTower": 4,
          "note": "三防铝合金风机"
        },
        {
          "id": "m_179817249053406",
          "categoryKey": "fill",
          "category": "填料",
          "name": "",
          "spec": "915*1648",
          "unit": "张",
          "qtyPerTower": 280,
          "note": "A/B面各140"
        },
        {
          "id": "m_179817249053407",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ25*5040*0.6",
          "unit": "支",
          "qtyPerTower": 150,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053408",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ25*4950*0.6",
          "unit": "支",
          "qtyPerTower": 150,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053409",
          "categoryKey": "elbow",
          "category": "弯头",
          "name": "",
          "spec": "Φ25*76*0.6",
          "unit": "个",
          "qtyPerTower": 225,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053410",
          "categoryKey": "spray-pump",
          "category": "喷淋水泵",
          "name": "",
          "spec": "上海凯泉P=7.5kw,Q=143m³/h,H=10m",
          "unit": "台",
          "qtyPerTower": 1,
          "note": ""
        },
        {
          "id": "m_179817249053411",
          "categoryKey": "circ-pump",
          "category": "循环水泵",
          "name": "",
          "spec": "上海凯泉3台，2用1备P=22kw,Q=160m³/h,H=32m",
          "unit": "台",
          "qtyPerTower": 3,
          "note": ""
        },
        {
          "id": "m_179817249053412",
          "categoryKey": "pvc-board",
          "category": "PVC板",
          "name": "",
          "spec": "",
          "unit": "张",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053413",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053414",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "",
          "unit": "片",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053415",
          "categoryKey": "cooler-header-pipe",
          "category": "冷却器分汇水管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053416",
          "categoryKey": "spray-conn-main",
          "category": "喷淋连接总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053417",
          "categoryKey": "spray-conn-branch",
          "category": "喷淋连接分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053418",
          "categoryKey": "spray-main",
          "category": "喷淋总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053419",
          "categoryKey": "spray-branch",
          "category": "喷淋分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053420",
          "categoryKey": "spray-nozzle",
          "category": "喷淋头",
          "name": "",
          "spec": "",
          "unit": "个",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053421",
          "categoryKey": "channel-steel",
          "category": "底部槽钢",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053422",
          "categoryKey": "control-cabinet",
          "category": "电控柜",
          "name": "",
          "spec": "1台",
          "unit": "台",
          "qtyPerTower": 1,
          "note": ""
        },
        {
          "id": "m_179817249053423",
          "categoryKey": "water-tank",
          "category": "水箱",
          "name": "",
          "spec": "3T",
          "unit": "台",
          "qtyPerTower": 1,
          "note": "规格：3T\n材质：304不锈钢"
        },
        {
          "id": "m_179817249053424",
          "categoryKey": "aux",
          "category": "辅机",
          "name": "",
          "spec": "",
          "unit": "",
          "qtyPerTower": null,
          "note": ""
        }
      ],
      "createdAt": "2026-12-25T12:10:57+08:00",
      "updatedAt": "2026-12-25T12:21:30+08:00"
    },
    {
      "id": "tw_1798171858225",
      "modelCode": "KBL-350T",
      "configurationName": "",
      "towerQty": 1,
      "status": "draft",
      "note": "",
      "materials": [
        {
          "id": "m_179817249053501",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2400*1250*1.8",
          "unit": "张",
          "qtyPerTower": 13,
          "note": "304"
        },
        {
          "id": "m_179817249053502",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2600*1220*1",
          "unit": "张",
          "qtyPerTower": 6,
          "note": "304"
        },
        {
          "id": "m_179817249053503",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "3000*1250*1.8",
          "unit": "张",
          "qtyPerTower": 1,
          "note": "304"
        },
        {
          "id": "m_179817249053504",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2800*1250*1.8",
          "unit": "张",
          "qtyPerTower": 26,
          "note": "304"
        },
        {
          "id": "m_179817249053505",
          "categoryKey": "fan",
          "category": "风机",
          "name": "",
          "spec": "11# 3kw",
          "unit": "台",
          "qtyPerTower": 4,
          "note": "三防铝合金风机"
        },
        {
          "id": "m_179817249053506",
          "categoryKey": "fill",
          "category": "填料",
          "name": "",
          "spec": "915*1648",
          "unit": "张",
          "qtyPerTower": 280,
          "note": "A/B面各140张。"
        },
        {
          "id": "m_179817249053507",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ25*4950*0.6",
          "unit": "支",
          "qtyPerTower": 176,
          "note": "304"
        },
        {
          "id": "m_179817249053508",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ25*5040*0.6",
          "unit": "支",
          "qtyPerTower": 176,
          "note": "304"
        },
        {
          "id": "m_179817249053509",
          "categoryKey": "elbow",
          "category": "弯头",
          "name": "",
          "spec": "Φ25*76*0.6",
          "unit": "个",
          "qtyPerTower": 264,
          "note": "304"
        },
        {
          "id": "m_179817249053510",
          "categoryKey": "spray-pump",
          "category": "喷淋水泵",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053511",
          "categoryKey": "circ-pump",
          "category": "循环水泵",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053512",
          "categoryKey": "pvc-board",
          "category": "PVC板",
          "name": "",
          "spec": "1070*310mm",
          "unit": "张",
          "qtyPerTower": 32,
          "note": ""
        },
        {
          "id": "m_179817249053513",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "DN250不锈钢管（厚度4.5mm）",
          "unit": "根",
          "qtyPerTower": 3,
          "note": "制做12支，单支管长1250mm，总长15000mm"
        },
        {
          "id": "m_179817249053514",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "DN250不锈钢法兰\n（8孔）",
          "unit": "片",
          "qtyPerTower": 12,
          "note": "配给12支DN250不锈钢管"
        },
        {
          "id": "m_179817249053515",
          "categoryKey": "cooler-header-pipe",
          "category": "冷却器分汇水管",
          "name": "",
          "spec": "DN125不锈钢管\n（厚度4mm）",
          "unit": "根",
          "qtyPerTower": null,
          "note": "6.78米"
        },
        {
          "id": "m_179817249053516",
          "categoryKey": "spray-conn-main",
          "category": "喷淋连接总管",
          "name": "",
          "spec": "DN125铁管",
          "unit": "根",
          "qtyPerTower": null,
          "note": "2.16米，配2个DN125铁法兰"
        },
        {
          "id": "m_179817249053517",
          "categoryKey": "spray-conn-branch",
          "category": "喷淋连接分管",
          "name": "",
          "spec": "DN80铁管",
          "unit": "根",
          "qtyPerTower": null,
          "note": "0.3米，配6个DN80铁法兰"
        },
        {
          "id": "m_179817249053518",
          "categoryKey": "spray-main",
          "category": "喷淋总管",
          "name": "",
          "spec": "DN125PVC管",
          "unit": "根",
          "qtyPerTower": null,
          "note": "3.5米，\n配6个DN125PVC弯头，配2个DN125PVC法兰"
        },
        {
          "id": "m_179817249053519",
          "categoryKey": "spray-branch",
          "category": "喷淋分管",
          "name": "",
          "spec": "DN80PVC管",
          "unit": "根",
          "qtyPerTower": null,
          "note": "30.18米，配6个DN80PVC法兰"
        },
        {
          "id": "m_179817249053520",
          "categoryKey": "spray-nozzle",
          "category": "喷淋头",
          "name": "",
          "spec": "",
          "unit": "个",
          "qtyPerTower": 348,
          "note": ""
        },
        {
          "id": "m_179817249053521",
          "categoryKey": "channel-steel",
          "category": "底部槽钢",
          "name": "",
          "spec": "12#（常规规格）",
          "unit": "根",
          "qtyPerTower": null,
          "note": "61.24米，"
        },
        {
          "id": "m_179817249053522",
          "categoryKey": "control-cabinet",
          "category": "电控柜",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053523",
          "categoryKey": "water-tank",
          "category": "水箱",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": null,
          "note": "规格：\n材质："
        },
        {
          "id": "m_179817249053524",
          "categoryKey": "aux",
          "category": "辅机",
          "name": "",
          "spec": "",
          "unit": "",
          "qtyPerTower": null,
          "note": ""
        }
      ],
      "createdAt": "2026-12-25T12:10:57+08:00",
      "updatedAt": "2026-12-25T12:21:30+08:00"
    },
    {
      "id": "tw_1798171858226",
      "modelCode": "KBL-400T",
      "configurationName": "",
      "towerQty": 1,
      "status": "draft",
      "note": "",
      "materials": [
        {
          "id": "m_179817249053601",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2800*1250*1.8",
          "unit": "张",
          "qtyPerTower": 26,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053602",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "3000*1250*1.8",
          "unit": "张",
          "qtyPerTower": 1,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053603",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2400*1250*1.8",
          "unit": "张",
          "qtyPerTower": 13,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053604",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2600*1220*1",
          "unit": "张",
          "qtyPerTower": 6,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053605",
          "categoryKey": "fan",
          "category": "风机",
          "name": "",
          "spec": "11# 4kw",
          "unit": "台",
          "qtyPerTower": 4,
          "note": "三防铝合金风机"
        },
        {
          "id": "m_179817249053606",
          "categoryKey": "fill",
          "category": "填料",
          "name": "",
          "spec": "915*1648",
          "unit": "张",
          "qtyPerTower": 280,
          "note": "A/B面各140"
        },
        {
          "id": "m_179817249053607",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ25*5040*0.6",
          "unit": "支",
          "qtyPerTower": 200,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053608",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ25*4950*0.6",
          "unit": "支",
          "qtyPerTower": 200,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053609",
          "categoryKey": "elbow",
          "category": "弯头",
          "name": "",
          "spec": "Φ25*76*0.6",
          "unit": "个",
          "qtyPerTower": 300,
          "note": "304不锈钢"
        },
        {
          "id": "m_179817249053610",
          "categoryKey": "spray-pump",
          "category": "喷淋水泵",
          "name": "",
          "spec": "P=7.5kw,Q=143m³/h,H=10m",
          "unit": "台",
          "qtyPerTower": 1,
          "note": ""
        },
        {
          "id": "m_179817249053611",
          "categoryKey": "circ-pump",
          "category": "循环水泵",
          "name": "",
          "spec": "P=90kw,Q=160m³/h,H=120m",
          "unit": "台",
          "qtyPerTower": 3,
          "note": ""
        },
        {
          "id": "m_179817249053612",
          "categoryKey": "pvc-board",
          "category": "PVC板",
          "name": "",
          "spec": "",
          "unit": "张",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053613",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053614",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "",
          "unit": "片",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053615",
          "categoryKey": "cooler-header-pipe",
          "category": "冷却器分汇水管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053616",
          "categoryKey": "spray-conn-main",
          "category": "喷淋连接总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053617",
          "categoryKey": "spray-conn-branch",
          "category": "喷淋连接分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053618",
          "categoryKey": "spray-main",
          "category": "喷淋总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053619",
          "categoryKey": "spray-branch",
          "category": "喷淋分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053620",
          "categoryKey": "spray-nozzle",
          "category": "喷淋头",
          "name": "",
          "spec": "",
          "unit": "个",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053621",
          "categoryKey": "channel-steel",
          "category": "底部槽钢",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053622",
          "categoryKey": "control-cabinet",
          "category": "电控柜",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": 1,
          "note": ""
        },
        {
          "id": "m_179817249053623",
          "categoryKey": "water-tank",
          "category": "水箱",
          "name": "",
          "spec": "7.5T",
          "unit": "台",
          "qtyPerTower": 1,
          "note": "规格：\n材质：304不锈钢"
        },
        {
          "id": "m_179817249053624",
          "categoryKey": "aux",
          "category": "辅机",
          "name": "",
          "spec": "",
          "unit": "",
          "qtyPerTower": null,
          "note": ""
        }
      ],
      "createdAt": "2026-12-25T12:10:57+08:00",
      "updatedAt": "2026-12-25T12:21:30+08:00"
    },
    {
      "id": "tw_1798171858227",
      "modelCode": "KBL-600T",
      "configurationName": "",
      "towerQty": 1,
      "status": "draft",
      "note": "",
      "materials": [
        {
          "id": "m_179817249053701",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "3000*1250*1.8",
          "unit": "张",
          "qtyPerTower": 36,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053702",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "3100*1250*1.8",
          "unit": "张",
          "qtyPerTower": 6,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053703",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "3200*1250*1.8",
          "unit": "张",
          "qtyPerTower": 2,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053704",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2800*1220*1",
          "unit": "张",
          "qtyPerTower": 11,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053705",
          "categoryKey": "fan",
          "category": "风机",
          "name": "",
          "spec": "11#，5.5kw",
          "unit": "台",
          "qtyPerTower": 4,
          "note": "三防铝合金风机"
        },
        {
          "id": "m_179817249053706",
          "categoryKey": "fill",
          "category": "填料",
          "name": "",
          "spec": "915*1854",
          "unit": "张",
          "qtyPerTower": 580,
          "note": "A/B面各290"
        },
        {
          "id": "m_179817249053707",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ25*5450*0.6",
          "unit": "支",
          "qtyPerTower": 312,
          "note": ""
        },
        {
          "id": "m_179817249053708",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ25*5350*0.6",
          "unit": "支",
          "qtyPerTower": 312,
          "note": ""
        },
        {
          "id": "m_179817249053709",
          "categoryKey": "elbow",
          "category": "弯头",
          "name": "",
          "spec": "Φ25*76*0.6",
          "unit": "个",
          "qtyPerTower": 468,
          "note": ""
        },
        {
          "id": "m_179817249053710",
          "categoryKey": "spray-pump",
          "category": "喷淋水泵",
          "name": "",
          "spec": "4kw，180m³/h，6m",
          "unit": "台",
          "qtyPerTower": 2,
          "note": ""
        },
        {
          "id": "m_179817249053711",
          "categoryKey": "circ-pump",
          "category": "循环水泵",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053712",
          "categoryKey": "pvc-board",
          "category": "PVC板",
          "name": "",
          "spec": "",
          "unit": "张",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053713",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053714",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "",
          "unit": "片",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053715",
          "categoryKey": "cooler-header-pipe",
          "category": "冷却器分汇水管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053716",
          "categoryKey": "spray-conn-main",
          "category": "喷淋连接总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053717",
          "categoryKey": "spray-conn-branch",
          "category": "喷淋连接分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053718",
          "categoryKey": "spray-main",
          "category": "喷淋总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053719",
          "categoryKey": "spray-branch",
          "category": "喷淋分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053720",
          "categoryKey": "spray-nozzle",
          "category": "喷淋头",
          "name": "",
          "spec": "",
          "unit": "个",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053721",
          "categoryKey": "channel-steel",
          "category": "底部槽钢",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053722",
          "categoryKey": "control-cabinet",
          "category": "电控柜",
          "name": "",
          "spec": "控制喷淋风机电柜",
          "unit": "台",
          "qtyPerTower": 1,
          "note": ""
        },
        {
          "id": "m_179817249053723",
          "categoryKey": "water-tank",
          "category": "水箱",
          "name": "",
          "spec": "",
          "unit": "台",
          "qtyPerTower": null,
          "note": "规格：\n材质："
        },
        {
          "id": "m_179817249053724",
          "categoryKey": "aux",
          "category": "辅机",
          "name": "",
          "spec": "",
          "unit": "",
          "qtyPerTower": null,
          "note": ""
        }
      ],
      "createdAt": "2026-12-25T12:10:57+08:00",
      "updatedAt": "2026-12-25T12:21:30+08:00"
    },
    {
      "id": "tw_1798171858228",
      "modelCode": "KBL-800T",
      "configurationName": "",
      "towerQty": 1,
      "status": "draft",
      "note": "原表型号：KBL-13#",
      "materials": [
        {
          "id": "m_179817249053801",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "3200*1220*1.8",
          "unit": "张",
          "qtyPerTower": 5,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053802",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2900*1220*1.8",
          "unit": "张",
          "qtyPerTower": 6,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053803",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "3000*1220*1.8",
          "unit": "张",
          "qtyPerTower": 5,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053804",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2000*1220*1.8",
          "unit": "张",
          "qtyPerTower": 30,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053805",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2850*1220*1.8",
          "unit": "张",
          "qtyPerTower": 10,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053806",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2150*1220*1.8",
          "unit": "张",
          "qtyPerTower": 7,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053807",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2700*1220*1.8",
          "unit": "张",
          "qtyPerTower": 6,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053808",
          "categoryKey": "panel",
          "category": "板件",
          "name": "",
          "spec": "2800*1220*1",
          "unit": "张",
          "qtyPerTower": 20,
          "note": "镀镁铝锌板"
        },
        {
          "id": "m_179817249053809",
          "categoryKey": "fan",
          "category": "风机",
          "name": "",
          "spec": "13#，5.5kw",
          "unit": "台",
          "qtyPerTower": 5,
          "note": "三防铝合金风机"
        },
        {
          "id": "m_179817249053810",
          "categoryKey": "fill",
          "category": "填料",
          "name": "",
          "spec": "915*1860",
          "unit": "张",
          "qtyPerTower": 860,
          "note": "A/B面各430"
        },
        {
          "id": "m_179817249053811",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ22*7100*0.6",
          "unit": "支",
          "qtyPerTower": 544,
          "note": "U型管按图纸加工"
        },
        {
          "id": "m_179817249053812",
          "categoryKey": "cooler",
          "category": "冷却器",
          "name": "",
          "spec": "Φ22*6980*0.6",
          "unit": "支",
          "qtyPerTower": 272,
          "note": "U型管按图纸加工"
        },
        {
          "id": "m_179817249053813",
          "categoryKey": "elbow",
          "category": "弯头",
          "name": "",
          "spec": "Φ22*60*0.6",
          "unit": "个",
          "qtyPerTower": 544,
          "note": "U型管按图纸加工"
        },
        {
          "id": "m_179817249053814",
          "categoryKey": "spray-pump",
          "category": "喷淋水泵",
          "name": "",
          "spec": "P=7.5kw,Q=286m³/h,H=5m",
          "unit": "台",
          "qtyPerTower": 2,
          "note": ""
        },
        {
          "id": "m_179817249053815",
          "categoryKey": "circ-pump",
          "category": "循环水泵",
          "name": "",
          "spec": "P=55kw,Q=300m³/h,H=48m",
          "unit": "台",
          "qtyPerTower": 3,
          "note": ""
        },
        {
          "id": "m_179817249053816",
          "categoryKey": "pvc-board",
          "category": "PVC板",
          "name": "",
          "spec": "",
          "unit": "张",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053817",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053818",
          "categoryKey": "cooler-main-pipe",
          "category": "冷却器进出总管径",
          "name": "",
          "spec": "",
          "unit": "片",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053819",
          "categoryKey": "cooler-header-pipe",
          "category": "冷却器分汇水管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053820",
          "categoryKey": "spray-conn-main",
          "category": "喷淋连接总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053821",
          "categoryKey": "spray-conn-branch",
          "category": "喷淋连接分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053822",
          "categoryKey": "spray-main",
          "category": "喷淋总管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053823",
          "categoryKey": "spray-branch",
          "category": "喷淋分管",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053824",
          "categoryKey": "spray-nozzle",
          "category": "喷淋头",
          "name": "",
          "spec": "",
          "unit": "个",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053825",
          "categoryKey": "channel-steel",
          "category": "底部槽钢",
          "name": "",
          "spec": "",
          "unit": "根",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053826",
          "categoryKey": "control-cabinet",
          "category": "电控柜",
          "name": "",
          "spec": "配套PLC系統(S7-200SMART)施耐德电器",
          "unit": "台",
          "qtyPerTower": null,
          "note": ""
        },
        {
          "id": "m_179817249053827",
          "categoryKey": "water-tank",
          "category": "水箱",
          "name": "",
          "spec": "304不锈钢水箱\n6T(除顶板外，其余均为2mm)",
          "unit": "台",
          "qtyPerTower": 1,
          "note": "规格：6T\n材质：304不锈钢\n除顶板外，其余均为2mm"
        },
        {
          "id": "m_179817249053828",
          "categoryKey": "aux",
          "category": "辅机",
          "name": "",
          "spec": "",
          "unit": "",
          "qtyPerTower": null,
          "note": ""
        }
      ],
      "createdAt": "2026-12-25T12:10:57+08:00",
      "updatedAt": "2026-12-25T12:21:30+08:00"
    }
  ]
};
