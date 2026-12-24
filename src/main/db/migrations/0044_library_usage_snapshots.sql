-- 0044：资料库业务使用快照（阶段 6）
-- 1) scheme_generations：每次实际生成采购方案时记录一条方案生成记录；
-- 2) library_usage_refs：记录方案/订单实际引用的资料文件版本快照（不存解析正文，不引用当前版本）。
-- 只新增表与索引，不改动任何旧表和历史数据。

CREATE TABLE IF NOT EXISTS scheme_generations (
  id TEXT PRIMARY KEY,
  configuration_id TEXT NOT NULL,
  revision_id TEXT,
  tower_qty INTEGER NOT NULL,
  customer_name TEXT,
  note TEXT,
  generated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheme_generations_config ON scheme_generations(configuration_id, generated_at);

CREATE TABLE IF NOT EXISTS library_usage_refs (
  id TEXT PRIMARY KEY,
  business_type TEXT NOT NULL CHECK (business_type IN ('scheme', 'order')),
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
  content_used INTEGER NOT NULL DEFAULT 0 CHECK (content_used IN (0, 1)),
  used_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_library_usage_business ON library_usage_refs(business_type, business_id);
CREATE INDEX IF NOT EXISTS idx_library_usage_config ON library_usage_refs(configuration_id, used_at);
CREATE INDEX IF NOT EXISTS idx_library_usage_file ON library_usage_refs(file_id);