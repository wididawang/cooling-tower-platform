-- 物料行直接挂到卡片 id 上：改名、删卡、恢复都不用再批量改塔型文字，
-- tower_model 列保留为冗余展示（Excel 文件名、历史快照还用它），但查询以 card_id 为准。
ALTER TABLE materials ADD COLUMN card_id TEXT;

CREATE INDEX IF NOT EXISTS idx_materials_card ON materials(card_id);

-- 卡片类型由人指定：开式 / 闭式。不再靠型号里有没有 KBL 猜。
ALTER TABLE material_cards ADD COLUMN kind TEXT;

UPDATE material_cards
SET kind = CASE WHEN upper(tower_model) LIKE '%KBL%' THEN 'closed' ELSE 'open' END
WHERE kind IS NULL;

CREATE INDEX IF NOT EXISTS idx_material_cards_kind ON material_cards(kind);
