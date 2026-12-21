-- 0031：库存材料归档、收货冲销、型号回填批次记录；只加列/加表，不改历史数量与业务记录。
ALTER TABLE inventory_items ADD COLUMN deleted_at TEXT;
-- 唯一键只约束未归档材料，归档后允许重新建立同名同规格材料
DROP INDEX IF EXISTS idx_inventory_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_inventory_key ON inventory_items(name, spec) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_inventory_items_deleted ON inventory_items(deleted_at);

ALTER TABLE purchase_receipts ADD COLUMN status TEXT NOT NULL DEFAULT 'posted';
ALTER TABLE purchase_receipts ADD COLUMN reversed_at TEXT;
ALTER TABLE purchase_receipts ADD COLUMN reversed_by TEXT;
ALTER TABLE purchase_receipts ADD COLUMN reversal_reason TEXT;
ALTER TABLE purchase_receipts ADD COLUMN reversal_movement_id TEXT;
CREATE INDEX IF NOT EXISTS idx_purchase_receipts_tracking_status ON purchase_receipts(tracking_id, status);

CREATE TABLE IF NOT EXISTS model_backfill_batches (
  id TEXT PRIMARY KEY,
  operator TEXT,
  created_at TEXT NOT NULL,
  rolled_back_at TEXT,
  note TEXT
);
CREATE TABLE IF NOT EXISTS model_backfill_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL REFERENCES model_backfill_batches(id) ON DELETE CASCADE,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  old_model_id TEXT,
  new_model_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_model_backfill_items_batch ON model_backfill_items(batch_id);