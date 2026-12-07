-- 多塔型合并订单：订单里存每台塔的型号/台数，明细行记住属于哪台塔
ALTER TABLE purchase_orders ADD COLUMN towers_json TEXT;
ALTER TABLE purchase_items ADD COLUMN tower_model TEXT;
CREATE INDEX IF NOT EXISTS idx_purchase_items_order_tower ON purchase_items(order_id, tower_model);
