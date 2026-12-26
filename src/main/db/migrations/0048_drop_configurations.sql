-- 0048：删除「配置」功能，资料归到型号级 —— 非破坏性归档迁移
--
-- 裁决依据：去配置化由 Joseph 2026-12-26 裁决确认（配置功能没用，配置层删除、资料归型号级）；
-- 本迁移为归档式（v1.1，执行指令02）：凡被删除的数据先完整写入 archive_0048_* 归档表，再删结构。
-- 归档数据保留至 Joseph 决定清理，不自动删除。
--
-- 归档表清单（均为「原表全部列 + archived_at + archive_reason + storage_kind」）：
--   archive_0048_tower_configurations      （表删除）
--   archive_0048_configuration_revisions   （表删除）
--   archive_0048_configuration_specs       （表删除）
--   archive_0048_engineering_file_sets     （表删除）
--   archive_0048_engineering_file_entries  （表删除）
--   archive_0048_scheme_generations        （表删除）
--   archive_0048_library_usage_refs        （表删除）
--   archive_0048_project_library_bindings  （表删除）
--   archive_0048_customer_orders           （表重建，行级归档）
--   archive_0048_order_snapshots           （表重建，行级归档）
--   archive_0048_order_file_snapshots      （表重建，行级归档）
--   archive_0048_material_cards            （行级归档：重复用料卡）
--   archive_0048_materials                 （行级归档：归档卡上的物料）
--
-- 重复用料卡保留规则（Joseph 2026-12-26 确认，不硬编码任何业务 ID）：
--   同一 model_id 存在多张未软删卡时，保留「物料条数最多」的一张；
--   条数并列取 created_at 最晚；仍并列按卡 id 升序取第一个。
--   未保留的卡及其物料全部归档。
--
-- 执行顺序（foreign_keys=ON 时 DROP TABLE 等价于隐式 DELETE，会触发外键动作，
-- 因此必须：全部归档 → 先删子表、后删父表）。
-- 整个迁移由执行器包在单一事务里，任一步失败整批回滚。

-- ========== 第 0 步：建归档表（结构与原表一致 + 归档元数据列） ==========

CREATE TABLE IF NOT EXISTS archive_0048_tower_configurations (
  id TEXT PRIMARY KEY,
  tower_model_id TEXT NOT NULL,
  configuration_code TEXT NOT NULL,
  configuration_name TEXT NOT NULL,
  product_category TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  current_revision_id TEXT,
  is_legacy_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'dropped_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_configuration_revisions (
  id TEXT PRIMARY KEY,
  configuration_id TEXT NOT NULL,
  revision_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  material_snapshot_json TEXT,
  specification_snapshot_json TEXT,
  engineering_file_snapshot_json TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT,
  note TEXT,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'dropped_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_configuration_specs (
  id TEXT PRIMARY KEY,
  configuration_id TEXT NOT NULL,
  attribute_key TEXT NOT NULL,
  attribute_name TEXT NOT NULL,
  attribute_value TEXT NOT NULL,
  unit TEXT,
  created_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'dropped_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_engineering_file_sets (
  id TEXT PRIMARY KEY,
  configuration_id TEXT NOT NULL,
  revision_id TEXT,
  cad_directory TEXT,
  cad_main_file TEXT,
  inventor_directory TEXT,
  inventor_assembly_file TEXT,
  source_root TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'dropped_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_engineering_file_entries (
  id TEXT PRIMARY KEY,
  file_set_id TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  absolute_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_extension TEXT,
  file_role TEXT,
  file_size INTEGER,
  modified_at TEXT,
  file_hash TEXT,
  exists_status TEXT NOT NULL DEFAULT 'unknown',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'dropped_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_scheme_generations (
  id TEXT PRIMARY KEY,
  configuration_id TEXT NOT NULL,
  revision_id TEXT,
  tower_qty INTEGER NOT NULL,
  customer_name TEXT,
  note TEXT,
  generated_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'dropped_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_library_usage_refs (
  id TEXT PRIMARY KEY,
  business_type TEXT NOT NULL,
  business_id TEXT NOT NULL,
  configuration_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  file_version_id TEXT NOT NULL,
  version_number INTEGER NOT NULL DEFAULT 1,
  file_name TEXT NOT NULL,
  folder_id TEXT,
  folder_path TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
  checksum TEXT NOT NULL,
  parse_status TEXT NOT NULL,
  content_used INTEGER NOT NULL DEFAULT 0,
  used_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'dropped_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_project_library_bindings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  include_subfolders INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'dropped_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_customer_orders (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  tower_qty INTEGER NOT NULL,
  configuration_id TEXT,
  revision_id TEXT,
  model_code TEXT,
  configuration_code TEXT,
  configuration_name TEXT,
  revision_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  confirmed_at TEXT,
  cancelled_at TEXT,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'recreated_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_order_snapshots (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  configuration_id TEXT,
  revision_id TEXT,
  configuration_snapshot_json TEXT,
  material_snapshot_json TEXT,
  calculation_snapshot_json TEXT,
  engineering_snapshot_json TEXT,
  library_version TEXT,
  created_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'recreated_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_order_file_snapshots (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL,
  file_type TEXT,
  original_directory TEXT,
  original_file_path TEXT,
  file_name TEXT,
  revision TEXT,
  file_exists_at_order_time INTEGER,
  created_at TEXT NOT NULL,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'recreated_table'
);

CREATE TABLE IF NOT EXISTS archive_0048_material_cards (
  id TEXT PRIMARY KEY,
  tower_model TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  original_model TEXT,
  kind TEXT,
  category_order TEXT,
  model_id TEXT,
  configuration_id TEXT,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'duplicate_card'
);

CREATE TABLE IF NOT EXISTS archive_0048_materials (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  tower_model TEXT NOT NULL,
  name TEXT NOT NULL,
  spec TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  qty_per_tower REAL,
  note TEXT,
  source TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  card_id TEXT,
  model_id TEXT,
  qty_blank_confirmed INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT NOT NULL,
  archive_reason TEXT NOT NULL,
  storage_kind TEXT NOT NULL DEFAULT 'duplicate_card_material'
);

-- ========== 第 1 步：归档（先归档，后删除；此时原表结构未动） ==========

-- 1a) 表级归档：整表复制（含 CHECK 约束的列值原样带走，不带原表约束）
INSERT INTO archive_0048_tower_configurations (id, tower_model_id, configuration_code, configuration_name, product_category, description, status, current_revision_id, is_legacy_default, created_at, updated_at, archived_at, archive_reason, storage_kind)
SELECT id, tower_model_id, configuration_code, configuration_name, product_category, description, status, current_revision_id, is_legacy_default, created_at, updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：删除配置层前完整归档', 'dropped_table'
FROM tower_configurations;

INSERT INTO archive_0048_configuration_revisions (id, configuration_id, revision_code, status, material_snapshot_json, specification_snapshot_json, engineering_file_snapshot_json, created_at, created_by, note, archived_at, archive_reason, storage_kind)
SELECT id, configuration_id, revision_code, status, material_snapshot_json, specification_snapshot_json, engineering_file_snapshot_json, created_at, created_by, note, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：删除配置层前完整归档', 'dropped_table'
FROM configuration_revisions;

INSERT INTO archive_0048_configuration_specs (id, configuration_id, attribute_key, attribute_name, attribute_value, unit, created_at, archived_at, archive_reason, storage_kind)
SELECT id, configuration_id, attribute_key, attribute_name, attribute_value, unit, created_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：删除配置层前完整归档', 'dropped_table'
FROM configuration_specs;

INSERT INTO archive_0048_engineering_file_sets (id, configuration_id, revision_id, cad_directory, cad_main_file, inventor_directory, inventor_assembly_file, source_root, created_at, updated_at, archived_at, archive_reason, storage_kind)
SELECT id, configuration_id, revision_id, cad_directory, cad_main_file, inventor_directory, inventor_assembly_file, source_root, created_at, updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：删除配置层前完整归档', 'dropped_table'
FROM engineering_file_sets;

INSERT INTO archive_0048_engineering_file_entries (id, file_set_id, relative_path, absolute_path, file_name, file_extension, file_role, file_size, modified_at, file_hash, exists_status, created_at, updated_at, archived_at, archive_reason, storage_kind)
SELECT id, file_set_id, relative_path, absolute_path, file_name, file_extension, file_role, file_size, modified_at, file_hash, exists_status, created_at, updated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：删除配置层前完整归档', 'dropped_table'
FROM engineering_file_entries;

INSERT INTO archive_0048_scheme_generations (id, configuration_id, revision_id, tower_qty, customer_name, note, generated_at, archived_at, archive_reason, storage_kind)
SELECT id, configuration_id, revision_id, tower_qty, customer_name, note, generated_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：删除配置层前完整归档', 'dropped_table'
FROM scheme_generations;

INSERT INTO archive_0048_library_usage_refs (id, business_type, business_id, configuration_id, file_id, file_version_id, version_number, file_name, folder_id, folder_path, file_size, checksum, parse_status, content_used, used_at, archived_at, archive_reason, storage_kind)
SELECT id, business_type, business_id, configuration_id, file_id, file_version_id, version_number, file_name, folder_id, folder_path, file_size, checksum, parse_status, content_used, used_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：删除配置层前完整归档', 'dropped_table'
FROM library_usage_refs;

INSERT INTO archive_0048_project_library_bindings (id, project_id, folder_id, include_subfolders, created_at, archived_at, archive_reason, storage_kind)
SELECT id, project_id, folder_id, include_subfolders, created_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：删除配置层前完整归档', 'dropped_table'
FROM project_library_bindings;

-- 1b) 订单三表：行级归档（空表也会照常执行，保证任何库都有归档痕迹）
INSERT INTO archive_0048_customer_orders (id, customer_name, note, status, tower_qty, configuration_id, revision_id, model_code, configuration_code, configuration_name, revision_code, created_at, updated_at, confirmed_at, cancelled_at, archived_at, archive_reason, storage_kind)
SELECT id, customer_name, note, status, tower_qty, configuration_id, revision_id, model_code, configuration_code, configuration_name, revision_code, created_at, updated_at, confirmed_at, cancelled_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：订单表重建为型号级前归档', 'recreated_table'
FROM customer_orders;

INSERT INTO archive_0048_order_snapshots (id, order_id, configuration_id, revision_id, configuration_snapshot_json, material_snapshot_json, calculation_snapshot_json, engineering_snapshot_json, library_version, created_at, archived_at, archive_reason, storage_kind)
SELECT id, order_id, configuration_id, revision_id, configuration_snapshot_json, material_snapshot_json, calculation_snapshot_json, engineering_snapshot_json, library_version, created_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：订单表重建为型号级前归档', 'recreated_table'
FROM order_snapshots;

INSERT INTO archive_0048_order_file_snapshots (id, snapshot_id, file_type, original_directory, original_file_path, file_name, revision, file_exists_at_order_time, created_at, archived_at, archive_reason, storage_kind)
SELECT id, snapshot_id, file_type, original_directory, original_file_path, file_name, revision, file_exists_at_order_time, created_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), '去配置化（Joseph 2026-12-26 裁决）：订单表重建为型号级前归档', 'recreated_table'
FROM order_file_snapshots;

-- 1c0) 先按塔型文本回填用料卡缺失的 model_id，避免 model_id 为空的重复卡
--      绕过下面的排名与型号级唯一索引（型号文本大小写不敏感匹配 model_code）。
UPDATE material_cards
SET model_id = (
  SELECT t.id FROM tower_models t
  WHERE upper(t.model_code) = upper(material_cards.tower_model)
  LIMIT 1
)
WHERE (model_id IS NULL OR model_id = '')
  AND EXISTS (
    SELECT 1 FROM tower_models t
    WHERE upper(t.model_code) = upper(material_cards.tower_model)
  );

-- 1c) 重复用料卡识别（Joseph 确认规则：保留物料条数最多的一张；
--     并列取 created_at 最晚；仍并列按 id 升序取第一个）。
--     archived_cards = 同型号多卡中未被选中保留的全部未软删卡。
DROP TABLE IF EXISTS temp.archive_0048_card_rank;
CREATE TEMP TABLE archive_0048_card_rank AS
SELECT c.id,
       ROW_NUMBER() OVER (
         PARTITION BY c.model_id
         ORDER BY (SELECT COUNT(*) FROM materials m WHERE m.card_id = c.id) DESC,
                  c.created_at DESC,
                  c.id ASC
       ) AS keep_rank,
       (SELECT COUNT(*) FROM materials m WHERE m.card_id = c.id) AS material_count
FROM material_cards c
WHERE c.deleted_at IS NULL AND c.model_id IS NOT NULL AND c.model_id <> '';

DROP TABLE IF EXISTS temp.archive_0048_archived_cards;
CREATE TEMP TABLE archive_0048_archived_cards AS
SELECT r.id AS card_id, r.material_count
FROM archive_0048_card_rank r
WHERE r.keep_rank > 1;

INSERT INTO archive_0048_material_cards (id, tower_model, note, created_at, updated_at, deleted_at, original_model, kind, category_order, model_id, configuration_id, archived_at, archive_reason, storage_kind)
SELECT c.id, c.tower_model, c.note, c.created_at, c.updated_at, c.deleted_at, c.original_model, c.kind, c.category_order, c.model_id, c.configuration_id,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       '去配置化（Joseph 2026-12-26 裁决）：同型号多卡按「物料条数最多，并列取 created_at 最晚，再并列按卡 id 升序」保留一张，其余归档',
       'duplicate_card'
FROM material_cards c
JOIN archive_0048_archived_cards a ON a.card_id = c.id;

INSERT INTO archive_0048_materials (id, category, tower_model, name, spec, unit, qty_per_tower, note, source, created_at, updated_at, card_id, model_id, qty_blank_confirmed, sort_order, archived_at, archive_reason, storage_kind)
SELECT m.id, m.category, m.tower_model, m.name, m.spec, m.unit, m.qty_per_tower, m.note, m.source, m.created_at, m.updated_at, m.card_id, m.model_id, m.qty_blank_confirmed, m.sort_order,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
       '去配置化（Joseph 2026-12-26 裁决）：所属重复用料卡被归档，物料随卡归档',
       'duplicate_card_material'
FROM materials m
JOIN archive_0048_archived_cards a ON a.card_id = m.card_id;

-- ========== 第 2 步：行删除（归档卡与其物料） ==========

DELETE FROM materials
WHERE card_id IN (SELECT card_id FROM archive_0048_archived_cards);

DELETE FROM material_cards
WHERE id IN (SELECT card_id FROM archive_0048_archived_cards);

-- ========== 第 3 步：补齐单台用料的 model_id（按所属用料卡归到型号） ==========

UPDATE materials
SET model_id = (SELECT c.model_id FROM material_cards c WHERE c.id = materials.card_id)
WHERE (model_id IS NULL OR model_id = '') AND card_id IS NOT NULL;

-- ========== 第 4 步：删索引与配置列 ==========

DROP INDEX IF EXISTS idx_material_cards_legacy_model;
DROP INDEX IF EXISTS idx_material_cards_config;
ALTER TABLE material_cards DROP COLUMN configuration_id;

-- 型号级有效卡唯一约束重建：一个型号只允许一张「未软删」的卡（软删口径）。
-- 旧 idx_material_cards_model（0036 已弃用）按塔型文本唯一且不含软删口径，一并重建：
DROP INDEX IF EXISTS idx_material_cards_model;
CREATE UNIQUE INDEX IF NOT EXISTS idx_material_cards_model_active
  ON material_cards(model_id) WHERE deleted_at IS NULL AND model_id IS NOT NULL;

-- ========== 第 5 步：删配置相关表（先子表、后父表；
--          foreign_keys=ON 下 DROP TABLE 等价隐式 DELETE，会触发级联，
--          数据已在第 1 步全部归档，且此处从叶子开始逐层删除，无幸存行引用被删表） ==========

DROP TABLE IF EXISTS engineering_file_entries;   -- 子 -> engineering_file_sets
DROP TABLE IF EXISTS engineering_file_sets;      -- 子 -> tower_configurations
DROP TABLE IF EXISTS configuration_specs;        -- 子 -> tower_configurations
DROP TABLE IF EXISTS configuration_revisions;    -- 子 -> tower_configurations
DROP TABLE IF EXISTS scheme_generations;         -- 无外键（逻辑引用配置）
DROP TABLE IF EXISTS library_usage_refs;         -- 无外键（逻辑引用配置）
DROP TABLE IF EXISTS project_library_bindings;   -- 引用 library_folders（不受影响）
DROP TABLE IF EXISTS tower_configurations;       -- 父表最后删

-- ========== 第 6 步：订单三表重建为型号级（行已归档） ==========

DROP INDEX IF EXISTS idx_order_snapshots_order;
DROP TABLE IF EXISTS order_file_snapshots;       -- 子 -> order_snapshots
DROP TABLE IF EXISTS order_snapshots;            -- 子 -> customer_orders
DROP TABLE IF EXISTS customer_orders;            -- 父表最后删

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

-- order_file_snapshots 结构不变，重建以保持与 order_snapshots 的外键链
CREATE TABLE order_file_snapshots (
  id TEXT PRIMARY KEY,
  snapshot_id TEXT NOT NULL REFERENCES order_snapshots(id) ON DELETE CASCADE,
  file_type TEXT,
  original_directory TEXT,
  original_file_path TEXT,
  file_name TEXT,
  revision TEXT,
  file_exists_at_order_time INTEGER,
  created_at TEXT NOT NULL
);

-- 清理临时表
DROP TABLE IF EXISTS temp.archive_0048_archived_cards;
DROP TABLE IF EXISTS temp.archive_0048_card_rank;
