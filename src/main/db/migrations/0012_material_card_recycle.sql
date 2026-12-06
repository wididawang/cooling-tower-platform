-- 单台用料卡片回收站：删卡不再直接 DELETE，先记 deleted_at，30 天内在界面可恢复
ALTER TABLE material_cards ADD COLUMN deleted_at TEXT;

-- 删除时塔型名会被改成「原名#删除时间戳」，这里留着原名，恢复时改回去
ALTER TABLE material_cards ADD COLUMN original_model TEXT;

CREATE INDEX IF NOT EXISTS idx_material_cards_deleted ON material_cards(deleted_at);
