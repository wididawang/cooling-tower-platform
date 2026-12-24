-- 0042：独立资料库模块（阶段 2）
-- 1) 旧资料库索引表（0003/0016/0025）改名为 legacy_* 归档保留，一条数据都不删除；
-- 2) 迁移前后在事务内核对归档行数，不一致直接抛错，整批事务回滚；
-- 3) 新建受管资料库表：library_folders / library_files / project_library_bindings /
--    library_file_versions，以及异步解析状态表 library_file_contents。
--
-- 注意：project_library_bindings.project_id 当前实际存储的是 tower_configurations.id
-- （当前业务以工程配置作为项目主体，不新增独立 projects 表）。后续新增真实项目实体时，
-- 必须通过迁移明确区分或回填，不能把该列误当成独立项目表的主键。

-- ---------- 迁移前计数快照 ----------
CREATE TEMP TABLE _m0042_counts (
  table_name TEXT PRIMARY KEY,
  row_count INTEGER NOT NULL
);

INSERT INTO _m0042_counts (table_name, row_count)
SELECT 'library_files', COUNT(*) FROM library_files
UNION ALL
SELECT 'library_dirs', COUNT(*) FROM library_dirs
UNION ALL
SELECT 'library_scan_generations', COUNT(*) FROM library_scan_generations;

-- ---------- 旧表归档（只改表名，不改数据） ----------
ALTER TABLE library_files RENAME TO legacy_library_files;
ALTER TABLE library_dirs RENAME TO legacy_library_dirs;
ALTER TABLE library_scan_generations RENAME TO legacy_library_scan_generations;

-- ---------- 迁移后核对归档行数 ----------
CREATE TEMP TABLE _m0042_verify (
  check_name TEXT PRIMARY KEY,
  ok INTEGER NOT NULL CHECK (ok = 1)
);

INSERT INTO _m0042_verify (check_name, ok)
SELECT 'legacy_library_files',
       CASE
         WHEN (SELECT row_count FROM _m0042_counts WHERE table_name = 'library_files')
              = (SELECT COUNT(*) FROM legacy_library_files)
         THEN 1 ELSE 0
       END;

INSERT INTO _m0042_verify (check_name, ok)
SELECT 'legacy_library_dirs',
       CASE
         WHEN (SELECT row_count FROM _m0042_counts WHERE table_name = 'library_dirs')
              = (SELECT COUNT(*) FROM legacy_library_dirs)
         THEN 1 ELSE 0
       END;

INSERT INTO _m0042_verify (check_name, ok)
SELECT 'legacy_library_scan_generations',
       CASE
         WHEN (SELECT row_count FROM _m0042_counts WHERE table_name = 'library_scan_generations')
              = (SELECT COUNT(*) FROM legacy_library_scan_generations)
         THEN 1 ELSE 0
       END;

DROP TABLE _m0042_verify;
DROP TABLE _m0042_counts;

-- ---------- 新资料库：文件夹 ----------
CREATE TABLE IF NOT EXISTS library_folders (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES library_folders(id),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_lib_folders_parent ON library_folders(parent_id);
CREATE INDEX IF NOT EXISTS idx_lib_folders_active ON library_folders(deleted_at, parent_id);

-- ---------- 新资料库：文件元数据（实际内容存放于受管存储目录，不存用户原始路径） ----------
CREATE TABLE IF NOT EXISTS library_files (
  id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL REFERENCES library_folders(id),
  name TEXT NOT NULL,
  extension TEXT,
  mime_type TEXT,
  file_size INTEGER NOT NULL CHECK (file_size >= 0),
  checksum TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_lib_files_folder ON library_files(folder_id);
CREATE INDEX IF NOT EXISTS idx_lib_files_active ON library_files(deleted_at, folder_id);
CREATE INDEX IF NOT EXISTS idx_lib_files_checksum ON library_files(checksum);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lib_files_storage_key ON library_files(storage_key);

-- ---------- 新资料库：文件版本 ----------
CREATE TABLE IF NOT EXISTS library_file_versions (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES library_files(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  checksum TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  file_size INTEGER NOT NULL CHECK (file_size >= 0),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lib_file_versions_file ON library_file_versions(file_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lib_file_versions_number ON library_file_versions(file_id, version_number);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lib_file_versions_storage_key ON library_file_versions(storage_key);

-- ---------- 项目（当前为 tower_configurations.id）关联资料库文件夹 ----------
CREATE TABLE IF NOT EXISTS project_library_bindings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  folder_id TEXT NOT NULL REFERENCES library_folders(id),
  include_subfolders INTEGER NOT NULL DEFAULT 1 CHECK (include_subfolders IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lib_bindings_project ON project_library_bindings(project_id);
CREATE INDEX IF NOT EXISTS idx_lib_bindings_folder ON project_library_bindings(folder_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lib_bindings_unique ON project_library_bindings(project_id, folder_id);

-- ---------- 异步解析状态与派生文本索引（解析文本单独落派生文件，不在数据库里塞大段正文） ----------
CREATE TABLE IF NOT EXISTS library_file_contents (
  file_id TEXT PRIMARY KEY REFERENCES library_files(id) ON DELETE CASCADE,
  checksum TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed', 'unsupported')),
  parser TEXT,
  derived_key TEXT,
  char_count INTEGER,
  error_message TEXT,
  parsed_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lib_file_contents_status ON library_file_contents(status);