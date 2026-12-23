-- V4.0 P4 客户订单：订单 + 冻结快照 + 文件位置快照
-- 客户订单编号取消：不设编号字段；历史订单只读展示保存时的快照

CREATE TABLE IF NOT EXISTS customer_orders (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  tower_qty INTEGER NOT NULL,
  configuration_id TEXT,
  revision_id TEXT,
  model_code TEXT,
  configuration_code TEXT,
  configuration_name TEXT,
  revision_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  confirmed_at TEXT,
  cancelled_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_customer_orders_created ON customer_orders(created_at);
CREATE INDEX IF NOT EXISTS idx_customer_orders_status ON customer_orders(status);
CREATE INDEX IF NOT EXISTS idx_customer_orders_customer ON customer_orders(customer_name);

CREATE TABLE IF NOT EXISTS order_snapshots (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
  configuration_id TEXT,
  revision_id TEXT,
  configuration_snapshot_json TEXT,
  material_snapshot_json TEXT,
  calculation_snapshot_json TEXT,
  engineering_snapshot_json TEXT,
  library_version TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_order_snapshots_order ON order_snapshots(order_id);

CREATE TABLE IF NOT EXISTS order_file_snapshots (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES order_snapshots(id) ON DELETE CASCADE,
  file_type TEXT,
  original_directory TEXT,
  original_file_path TEXT,
  file_name TEXT,
  revision TEXT,
  file_exists_at_order_time INTEGER,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_order_file_snapshots_snapshot ON order_file_snapshots(snapshot_id);