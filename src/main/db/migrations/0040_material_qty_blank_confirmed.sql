-- 客户确认单台用量留空的物料行，不再报「单台用量为空」
ALTER TABLE materials ADD COLUMN qty_blank_confirmed INTEGER NOT NULL DEFAULT 0;