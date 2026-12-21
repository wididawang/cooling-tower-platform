-- 0025: V0.7.1 / V0.8.0 数据安全与索引性能整改
-- 1) 资料库索引引入 generation（staging -> active 原子切换）
CREATE TABLE IF NOT EXISTS library_scan_generations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL DEFAULT 'staging' CHECK (status IN ('staging', 'active', 'superseded', 'failed', 'cancelled')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  file_count INTEGER NOT NULL DEFAULT 0,
  dir_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  partial_scan INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER,
  error TEXT,
  root_status_json TEXT,
  scanned_dir_count INTEGER NOT NULL DEFAULT 0,
  stat_error_count INTEGER NOT NULL DEFAULT 0,
  permission_error_count INTEGER NOT NULL DEFAULT 0,
  skipped_rule_count INTEGER NOT NULL DEFAULT 0,
  duplicate_path_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_library_scan_generations_status ON library_scan_generations(status, id);

ALTER TABLE library_files ADD COLUMN generation_id INTEGER NOT NULL DEFAULT 0;

-- 原唯一索引会阻止 staging 与 active 同路径并存；改为普通索引 + generation 维度唯一约束
DROP INDEX IF EXISTS idx_library_files_path;
CREATE INDEX IF NOT EXISTS idx_library_files_path ON library_files(path);
CREATE UNIQUE INDEX IF NOT EXISTS idx_library_files_generation_path ON library_files(generation_id, path);
CREATE INDEX IF NOT EXISTS idx_library_files_generation_modified ON library_files(generation_id, modified_at DESC, path ASC);
CREATE INDEX IF NOT EXISTS idx_library_files_generation_category ON library_files(generation_id, category);

CREATE TABLE IF NOT EXISTS library_dirs_new (
  path TEXT NOT NULL,
  generation_id INTEGER NOT NULL DEFAULT 0,
  parent TEXT NOT NULL,
  name TEXT NOT NULL,
  direct_files INTEGER NOT NULL DEFAULT 0,
  total_files INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (path, generation_id)
);

INSERT INTO library_dirs_new (path, generation_id, parent, name, direct_files, total_files, total_bytes)
  SELECT path, 0, parent, name, direct_files, total_files, total_bytes FROM library_dirs;

DROP TABLE library_dirs;
ALTER TABLE library_dirs_new RENAME TO library_dirs;
CREATE INDEX IF NOT EXISTS idx_library_dirs_parent ON library_dirs(generation_id, parent);

-- 旧索引归入一个 active generation，升级后立即可查
INSERT INTO library_scan_generations (status, started_at, finished_at, file_count, dir_count)
  SELECT 'active',
         COALESCE((SELECT MIN(scanned_at) FROM library_files), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
         strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
         (SELECT COUNT(*) FROM library_files),
         (SELECT COUNT(*) FROM library_dirs)
  WHERE (SELECT COUNT(*) FROM library_files) > 0 OR (SELECT COUNT(*) FROM library_dirs) > 0;

UPDATE library_files
  SET generation_id = (SELECT id FROM library_scan_generations WHERE status = 'active' ORDER BY id DESC LIMIT 1)
  WHERE generation_id = 0 AND EXISTS (SELECT 1 FROM library_scan_generations WHERE status = 'active');

UPDATE library_dirs
  SET generation_id = (SELECT id FROM library_scan_generations WHERE status = 'active' ORDER BY id DESC LIMIT 1)
  WHERE generation_id = 0 AND EXISTS (SELECT 1 FROM library_scan_generations WHERE status = 'active');

-- 2) 技术档案：软删除、原文件巡检状态、规范化路径 key（重复记录只报告，不静默合并）
ALTER TABLE technical_documents ADD COLUMN deleted_at TEXT;
ALTER TABLE technical_documents ADD COLUMN deleted_by TEXT;
ALTER TABLE technical_documents ADD COLUMN file_exists INTEGER NOT NULL DEFAULT 1;
ALTER TABLE technical_documents ADD COLUMN file_checked_at TEXT;
ALTER TABLE technical_documents ADD COLUMN file_path_key TEXT;

UPDATE technical_documents
  SET file_path_key = lower(replace(file_path, '\', '/'))
  WHERE file_path_key IS NULL;

CREATE INDEX IF NOT EXISTS idx_technical_documents_deleted ON technical_documents(deleted_at, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_technical_documents_path_key ON technical_documents(file_path_key);
CREATE INDEX IF NOT EXISTS idx_technical_documents_status_updated ON technical_documents(status, updated_at DESC);