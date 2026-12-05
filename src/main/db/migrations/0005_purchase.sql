-- 采购清单：物料资料库 + 订单 + 明细 + 分析记录（只加表，不动既有数据）
CREATE TABLE IF NOT EXISTS materials (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  tower_model TEXT NOT NULL,
  name TEXT NOT NULL,
  spec TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  qty_per_tower REAL,
  note TEXT,
  source TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_materials_key ON materials(category, tower_model, spec);
CREATE INDEX IF NOT EXISTS idx_materials_model ON materials(tower_model);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  model TEXT NOT NULL,
  customer TEXT,
  project_id TEXT,
  workspace_id TEXT,
  tower_qty REAL NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft',
  source_files TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_orders_code ON purchase_orders(code);

CREATE TABLE IF NOT EXISTS purchase_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL DEFAULT 0,
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  spec TEXT NOT NULL,
  unit TEXT,
  qty REAL NOT NULL DEFAULT 0,
  source_kind TEXT NOT NULL DEFAULT 'manual',
  evidence TEXT,
  conflict TEXT,
  note TEXT,
  material_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_purchase_items_order ON purchase_items(order_id);

CREATE TABLE IF NOT EXISTS analysis_runs (
  id TEXT PRIMARY KEY,
  order_id TEXT,
  input_path TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'rule',
  status TEXT NOT NULL DEFAULT 'done',
  summary TEXT,
  created_at TEXT NOT NULL
);
