-- 0036：V4.0 配置化资料库
-- 1) 新增塔型配置表、规格参数表、配置版本表；
-- 2) 用料卡挂到配置上（material_cards.configuration_id），拆掉「一个塔型只能一张卡」的两个旧唯一索引；
-- 3) 把 V3.0 的 17 张旧卡回填成各塔型的「默认配置」并生成 V1 版本，旧卡旧物料原样保留。
-- 不删除、不改写任何旧物料行；无法归属的物料（card_id 为空）不建配置，留给后续人工处理。

CREATE TABLE IF NOT EXISTS tower_configurations (
  id TEXT PRIMARY KEY,
  tower_model_id TEXT NOT NULL REFERENCES tower_models(id),
  configuration_code TEXT NOT NULL,
  configuration_name TEXT NOT NULL,
  product_category TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active',          -- active / disabled
  current_revision_id TEXT,
  is_legacy_default INTEGER NOT NULL DEFAULT 0,  -- 1 = 由 V3.0 旧用料卡回填的默认配置
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tower_configs_code ON tower_configurations(tower_model_id, configuration_code);
CREATE INDEX IF NOT EXISTS idx_tower_configs_model ON tower_configurations(tower_model_id);

CREATE TABLE IF NOT EXISTS configuration_specs (
  id TEXT PRIMARY KEY,
  configuration_id TEXT NOT NULL REFERENCES tower_configurations(id) ON DELETE CASCADE,
  attribute_key TEXT NOT NULL,
  attribute_name TEXT NOT NULL,
  attribute_value TEXT NOT NULL,
  unit TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_config_specs_key ON configuration_specs(configuration_id, attribute_key);

CREATE TABLE IF NOT EXISTS configuration_revisions (
  id TEXT PRIMARY KEY,
  configuration_id TEXT NOT NULL REFERENCES tower_configurations(id) ON DELETE CASCADE,
  revision_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',       -- published / obsolete
  material_snapshot_json TEXT,
  specification_snapshot_json TEXT,
  engineering_file_snapshot_json TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT,
  note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_config_revisions_code ON configuration_revisions(configuration_id, revision_code);

-- 用料卡挂配置
ALTER TABLE material_cards ADD COLUMN configuration_id TEXT;

-- 旧唯一索引换成按配置维度：旧卡（configuration_id 为空）仍按塔型唯一，配置卡按配置唯一
DROP INDEX IF EXISTS idx_material_cards_model;
CREATE UNIQUE INDEX IF NOT EXISTS idx_material_cards_legacy_model ON material_cards(tower_model) WHERE configuration_id IS NULL;

-- 物料的唯一维度从「分类+塔型+规格」改成「卡+分类+规格」：同一塔型下不同配置可以有相同规格
DROP INDEX IF EXISTS idx_materials_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_materials_card_spec ON materials(card_id, category, spec) WHERE card_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_materials_legacy_key ON materials(category, tower_model, spec) WHERE card_id IS NULL;

-- ---------- 回填：旧卡 → 塔型档案 + 默认配置 + V1 版本 ----------

INSERT OR IGNORE INTO tower_models (id, model_code, norm_key, status, note, created_at, updated_at)
SELECT 'tm_' || lower(hex(randomblob(8))),
       tower_model,
       upper(replace(replace(replace(replace(replace(tower_model, '-', ''), ' ', ''), '（', ''), '）', ''), '　', '')),
       'active',
       'V3.0 用料卡回填',
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM material_cards;

INSERT INTO tower_configurations (
  id, tower_model_id, configuration_code, configuration_name, product_category,
  description, status, current_revision_id, is_legacy_default, created_at, updated_at
)
SELECT 'cfg_default_' || c.id,
       tm.id,
       'DEFAULT',
       '默认配置（V3.0旧卡）',
       c.kind,
       '由 V3.0 单台用料卡迁移',
       'active',
       NULL,
       1,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM material_cards c
JOIN tower_models tm
  ON tm.norm_key = upper(replace(replace(replace(replace(replace(c.tower_model, '-', ''), ' ', ''), '（', ''), '）', ''), '　', ''));

UPDATE material_cards SET configuration_id = 'cfg_default_' || id WHERE configuration_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_material_cards_config ON material_cards(configuration_id) WHERE configuration_id IS NOT NULL;

UPDATE material_cards
SET model_id = (
  SELECT tm.id FROM tower_models tm
  WHERE tm.norm_key = upper(replace(replace(replace(replace(replace(material_cards.tower_model, '-', ''), ' ', ''), '（', ''), '）', ''), '　', ''))
)
WHERE model_id IS NULL;

UPDATE materials
SET model_id = (SELECT c.model_id FROM material_cards c WHERE c.id = materials.card_id)
WHERE model_id IS NULL AND card_id IS NOT NULL;

INSERT INTO configuration_revisions (
  id, configuration_id, revision_code, status,
  material_snapshot_json, specification_snapshot_json, engineering_file_snapshot_json,
  created_at, created_by, note
)
SELECT 'rev_' || c.id || '_v1',
       'cfg_default_' || c.id,
       'V1',
       'published',
       (SELECT COALESCE(json_group_array(json_object(
          'id', x.id, 'category', x.category, 'name', x.name, 'spec', x.spec,
          'unit', x.unit, 'qtyPerTower', x.qty_per_tower, 'note', x.note
        )), '[]')
        FROM (SELECT * FROM materials m WHERE m.card_id = c.id ORDER BY m.category, m.spec) x),
       '[]',
       'null',
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       'V3.0迁移',
       '默认配置初始版本（V3.0 旧卡）'
FROM material_cards c;

UPDATE tower_configurations
SET current_revision_id = (
  SELECT r.id FROM configuration_revisions r
  WHERE r.configuration_id = tower_configurations.id AND r.status = 'published'
  ORDER BY r.revision_code DESC LIMIT 1
)
WHERE current_revision_id IS NULL;