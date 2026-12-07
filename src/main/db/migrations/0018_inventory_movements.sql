-- 库存流水：每次入库/出库/调整/退库都留一条，库存数量可追溯、可退回
CREATE TABLE IF NOT EXISTS inventory_movements (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  qty REAL NOT NULL,
  before_qty REAL NOT NULL,
  after_qty REAL NOT NULL,
  order_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_item ON inventory_movements(item_id, created_at);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_order ON inventory_movements(order_id);

-- 老库存没有流水，先把当前数量记成一条期初，后面查历史至少有个起点
INSERT INTO inventory_movements (id, item_id, kind, qty, before_qty, after_qty, order_id, note, created_at)
SELECT lower(hex(randomblob(16))), id, 'initial', qty, 0, qty, NULL, '启用库存流水时的现有数量', updated_at
FROM inventory_items
WHERE qty > 0;
