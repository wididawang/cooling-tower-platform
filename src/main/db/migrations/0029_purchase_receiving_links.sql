-- 0029：采购明细 -> 跟踪 -> 收货 -> 库存入库闭环。只加列/加表，不改历史数据与计算公式。
ALTER TABLE purchase_trackings ADD COLUMN order_item_id TEXT;
ALTER TABLE purchase_trackings ADD COLUMN source_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_trackings_source ON purchase_trackings(source_key) WHERE source_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_purchase_trackings_order_item ON purchase_trackings(order_item_id);

ALTER TABLE inventory_movements ADD COLUMN source_type TEXT;
ALTER TABLE inventory_movements ADD COLUMN source_id TEXT;
-- 同一来源（收货明细行）对同一库存材料只能入库一次，防止重复记账
CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_movements_source
  ON inventory_movements(source_type, source_id, item_id) WHERE source_type IS NOT NULL AND source_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS purchase_receipts (
  id TEXT PRIMARY KEY,
  receipt_no TEXT NOT NULL,
  tracking_id TEXT NOT NULL,
  purchase_order_id TEXT,
  order_item_id TEXT,
  supplier_id TEXT,
  qty REAL NOT NULL,
  received_at TEXT NOT NULL,
  inspector TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_purchase_receipts_tracking ON purchase_receipts(tracking_id, received_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_receipts_no ON purchase_receipts(receipt_no);

CREATE TABLE IF NOT EXISTS purchase_receipt_items (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL REFERENCES purchase_receipts(id) ON DELETE CASCADE,
  tracking_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  qty REAL NOT NULL,
  unit TEXT,
  movement_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_purchase_receipt_items_receipt ON purchase_receipt_items(receipt_id);
CREATE INDEX IF NOT EXISTS idx_purchase_receipt_items_tracking ON purchase_receipt_items(tracking_id, created_at);