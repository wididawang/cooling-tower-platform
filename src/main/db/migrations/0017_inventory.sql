-- 库存材料：仓库里剩下的材料，建采购清单时按名称 + 规格匹配，用户确认后才扣减
CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  spec TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  qty REAL NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 同一个「名称 + 规格」只留一条，避免重复入库；匹配时按归一化后的键查
CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_key ON inventory_items(name, spec);
