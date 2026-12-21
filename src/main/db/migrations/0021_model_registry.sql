-- 0021：型号档案。只建结构，不搬迁数据、不回填 model_id。
-- model_id 故意不加外键：SQLite 无法给已有表补 FK，存量行本来就是 NULL。
CREATE TABLE IF NOT EXISTS tower_models (
  id TEXT PRIMARY KEY,
  model_code TEXT NOT NULL,                -- 展示用规范写法，如 KBL-500T
  norm_key TEXT NOT NULL,                  -- normalizeModelKey(model_code)，唯一
  status TEXT NOT NULL DEFAULT 'active',   -- active / merged / retired
  merged_into TEXT,                        -- status=merged 时指向合并后的型号 id
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tower_models_norm ON tower_models(norm_key);
CREATE INDEX IF NOT EXISTS idx_tower_models_status ON tower_models(status);
CREATE TABLE IF NOT EXISTS tower_aliases (
  id TEXT PRIMARY KEY,
  model_id TEXT NOT NULL REFERENCES tower_models(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,                     -- 原始写法，原样保存
  norm_alias TEXT NOT NULL,                -- normalizeModelKey(alias)
  source TEXT NOT NULL DEFAULT 'manual',   -- self / manual / import / seed
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tower_aliases_norm ON tower_aliases(norm_alias);
CREATE INDEX IF NOT EXISTS idx_tower_aliases_model ON tower_aliases(model_id);
ALTER TABLE material_cards ADD COLUMN model_id TEXT;
ALTER TABLE materials ADD COLUMN model_id TEXT;
ALTER TABLE purchase_orders ADD COLUMN model_id TEXT;
ALTER TABLE purchase_items ADD COLUMN model_id TEXT;
