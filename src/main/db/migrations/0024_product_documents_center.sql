-- 0024：产品技术数据库扩展 + 技术资料管理档案 + 资料分类 + 导入批次。
-- 只做增量：不动 0023 已导入的 12 条产品数据，原有业务表结构保持不变。
ALTER TABLE cooling_products ADD COLUMN series TEXT;
ALTER TABLE cooling_products ADD COLUMN product_name TEXT;
ALTER TABLE cooling_products ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE cooling_products ADD COLUMN source_row INTEGER;
ALTER TABLE cooling_products ADD COLUMN updated_by TEXT;

UPDATE cooling_products
SET series = category
WHERE series IS NULL OR TRIM(series) = '';

UPDATE cooling_products
SET product_name = category || ' ' || model_label || ' ' || CAST(CAST(nominal_tonnage AS INTEGER) AS TEXT) || 'T'
WHERE product_name IS NULL OR TRIM(product_name) = '';

CREATE INDEX IF NOT EXISTS idx_cooling_products_status ON cooling_products(status);

-- 产品参数修改记录：只记真正变化的字段，导入/手工/启停都能追溯前后值
CREATE TABLE IF NOT EXISTS product_change_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_code TEXT NOT NULL,
  action TEXT NOT NULL,
  field_label TEXT,
  old_value TEXT,
  new_value TEXT,
  source TEXT NOT NULL,
  operator TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_product_change_logs_code ON product_change_logs(product_code, created_at);

-- Excel 导入批次：每次确认导入写一条，记录文件、工作表、策略和增改统计
CREATE TABLE IF NOT EXISTS product_import_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  sheet_name TEXT NOT NULL,
  strategy TEXT NOT NULL,
  total_rows INTEGER NOT NULL,
  created_count INTEGER NOT NULL,
  updated_count INTEGER NOT NULL,
  skipped_count INTEGER NOT NULL,
  error_count INTEGER NOT NULL DEFAULT 0,
  operator TEXT,
  backup_file TEXT,
  created_at TEXT NOT NULL,
  detail_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_product_import_batches_time ON product_import_batches(created_at);

-- 技术资料分类：12 个内置分类 + 用户后续自行追加
CREATE TABLE IF NOT EXISTS doc_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  builtin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO doc_categories (name, sort_order, builtin, created_at) VALUES
('标准规范', 1, 1, '2026-12-18T00:00:00.000Z'),
('产品样本', 2, 1, '2026-12-18T00:00:00.000Z'),
('设计图纸', 3, 1, '2026-12-18T00:00:00.000Z'),
('技术方案', 4, 1, '2026-12-18T00:00:00.000Z'),
('计算书', 5, 1, '2026-12-18T00:00:00.000Z'),
('采购技术协议', 6, 1, '2026-12-18T00:00:00.000Z'),
('工艺文件', 7, 1, '2026-12-18T00:00:00.000Z'),
('检验报告', 8, 1, '2026-12-18T00:00:00.000Z'),
('安装调试', 9, 1, '2026-12-18T00:00:00.000Z'),
('运维手册', 10, 1, '2026-12-18T00:00:00.000Z'),
('项目资料', 11, 1, '2026-12-18T00:00:00.000Z'),
('其他资料', 12, 1, '2026-12-18T00:00:00.000Z');

-- 技术资料档案：和 library_files 的扫描索引分开存，重建索引不会冲掉档案信息。
-- 档案只记录原文件位置，不改名、不搬动；物理删除统一走系统回收站。
CREATE TABLE IF NOT EXISTS technical_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_code TEXT,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '其他资料',
  product_model TEXT,
  project_id TEXT,
  file_path TEXT NOT NULL,
  file_ext TEXT,
  file_size INTEGER NOT NULL DEFAULT 0,
  version TEXT,
  status TEXT NOT NULL DEFAULT 'valid',
  doc_date TEXT,
  source TEXT,
  owner TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_technical_documents_path ON technical_documents(file_path);
CREATE INDEX IF NOT EXISTS idx_technical_documents_category ON technical_documents(category);
CREATE INDEX IF NOT EXISTS idx_technical_documents_model ON technical_documents(product_model);
CREATE INDEX IF NOT EXISTS idx_technical_documents_status ON technical_documents(status);

CREATE TABLE IF NOT EXISTS technical_document_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  operator TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_technical_document_logs_doc ON technical_document_logs(document_id, created_at);