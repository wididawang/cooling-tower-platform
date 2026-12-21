-- 0030：采购跟踪可关联库存材料，用于计算在途数量与收货入库目标。只加列，不改历史数据。
ALTER TABLE purchase_trackings ADD COLUMN inventory_item_id TEXT;
CREATE INDEX IF NOT EXISTS idx_purchase_trackings_inventory_item ON purchase_trackings(inventory_item_id);