-- 0048：删除「配置」功能，资料归到型号级
-- 1) KBL-250T 保留「宏宇配置」那张用料卡和 20 条单台用料；V3.0 旧卡默认配置的用料卡与 12 条用料直接删除（不备份）
-- 2) 补齐单台用料缺失的 model_id
-- 3) 删除配置、规格参数、配置版本、工程文件绑定、配置关联资料库、方案资料引用快照相关表与列
-- 4) 客户订单 / 订单快照改成型号字段（当前 0 条订单，直接重建）

-- ---------- 1) KBL-250T 旧卡默认配置直接删除 ----------
DELETE FROM materials
WHERE card_id IN (
  SELECT id FROM material_cards WHERE configuration_id = 'cfg_default_28273fe3ba4b51464c759c8da57ba641'
);
DELETE FROM material_cards
WHERE configuration_id = 'cfg_default_28273fe3ba4b51464c759c8da57ba641';

-- ---------- 2) 补齐单台用料的 model_id（按所属用料卡归到型号） ----------
UPDATE materials
SET model_id = (SELECT c.model_id FROM material_cards c WHERE c.id = materials.card_id)
WHERE (model_id IS NULL OR model_id = '') AND card_id IS NOT NULL;

-- ---------- 3) 删除配置相关表与列 ----------
DROP INDEX IF EXISTS idx_material_cards_legacy_model;
DROP INDEX IF EXISTS idx_material_cards_config;
ALTER TABLE material_cards DROP COLUMN configuration_id;

DROP TABLE IF EXISTS configuration_specs;
DROP TABLE IF EXISTS configuration_revisions;
DROP TABLE IF EXISTS engineering_file_entries;
DROP TABLE IF EXISTS engineering_file_sets;
DROP TABLE IF EXISTS scheme_generations;
DROP TABLE IF EXISTS library_usage_refs;
DROP TABLE IF EXISTS project_library_bindings;
DROP TABLE IF EXISTS tower_configurations;

-- ---------- 4) 客户订单 / 订单快照 改为型号字段 ----------
DROP TABLE IF EXISTS order_file_snapshots;
DROP TABLE IF EXISTS order_snapshots;
DROP TABLE IF EXISTS customer_orders;

CREATE TABLE customer_orders (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  tower_qty INTEGER NOT NULL,
  model_id TEXT,
  model_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  confirmed_at TEXT,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_customer_orders_created ON customer_orders(created_at);
CREATE INDEX IF NOT EXISTS idx_customer_orders_status ON customer_orders(status);
CREATE INDEX IF NOT EXISTS idx_customer_orders_customer ON customer_orders(customer_name);

CREATE TABLE order_snapshots (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
  model_id TEXT,
  model_code TEXT,
  model_snapshot_json TEXT,
  material_snapshot_json TEXT,
  calculation_snapshot_json TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_order_snapshots_order ON order_snapshots(order_id);