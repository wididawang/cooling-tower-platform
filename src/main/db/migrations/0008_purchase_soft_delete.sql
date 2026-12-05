-- 软删除：删掉的行与订单只打时间戳，可恢复，关程序后也不会丢
ALTER TABLE purchase_items ADD COLUMN deleted_at TEXT;
ALTER TABLE purchase_orders ADD COLUMN deleted_at TEXT;
CREATE INDEX IF NOT EXISTS idx_purchase_items_deleted ON purchase_items(order_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_deleted ON purchase_orders(deleted_at);
