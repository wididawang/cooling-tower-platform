-- V4.0 P3 工程文件索引：每个配置一套工程文件绑定 + 只读扫描得到的文件条目索引
-- 不复制、不移动、不重命名、不修改原始文件；绝对路径与相对路径都按用户绑定的原始位置记录

CREATE TABLE IF NOT EXISTS engineering_file_sets (
  id TEXT PRIMARY KEY,
  configuration_id TEXT NOT NULL REFERENCES tower_configurations(id) ON DELETE CASCADE,
  revision_id TEXT,
  cad_directory TEXT,
  cad_main_file TEXT,
  inventor_directory TEXT,
  inventor_assembly_file TEXT,
  source_root TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_eng_file_sets_config ON engineering_file_sets(configuration_id);

CREATE TABLE IF NOT EXISTS engineering_file_entries (
  id TEXT PRIMARY KEY,
  file_set_id TEXT NOT NULL REFERENCES engineering_file_sets(id) ON DELETE CASCADE,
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
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_eng_file_entries_path ON engineering_file_entries(file_set_id, relative_path);
CREATE INDEX IF NOT EXISTS idx_eng_file_entries_set ON engineering_file_entries(file_set_id);