-- 0046：批量导入任务（第 11 阶段）
-- 一次整夹导入 = 一条 library_import_jobs 台账 + 逐文件条目 library_import_items（断点续跑/失败重试/内容重复标记）
-- + 相对路径到资料库文件夹的映射 library_import_folders。
-- 计数器口径：total_files = imported_count + failed_count + 待处理（pending 条目数）；
-- skipped_count 只记录扫描阶段被跳过的条目（符号链接/读不到等），不计入 total_files，也不计入成功。

CREATE TABLE IF NOT EXISTS library_import_jobs (
  id TEXT PRIMARY KEY,
  source_root TEXT NOT NULL,
  root_name TEXT NOT NULL,
  target_parent_id TEXT,
  root_folder_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'paused', 'completed', 'cancelled')),
  total_files INTEGER NOT NULL DEFAULT 0,
  total_folders INTEGER NOT NULL DEFAULT 0,
  imported_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_lib_import_jobs_status ON library_import_jobs(status, updated_at);
CREATE INDEX IF NOT EXISTS idx_lib_import_jobs_source ON library_import_jobs(source_root);

CREATE TABLE IF NOT EXISTS library_import_folders (
  job_id TEXT NOT NULL REFERENCES library_import_jobs(id) ON DELETE CASCADE,
  relative_path TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  PRIMARY KEY (job_id, relative_path)
);

CREATE TABLE IF NOT EXISTS library_import_items (
  job_id TEXT NOT NULL REFERENCES library_import_jobs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  relative_path TEXT NOT NULL,
  parent_relative_path TEXT NOT NULL,
  name TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  file_id TEXT,
  checksum TEXT,
  duplicate_of TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (job_id, relative_path)
);

CREATE INDEX IF NOT EXISTS idx_lib_import_items_status ON library_import_items(job_id, status, seq);
CREATE INDEX IF NOT EXISTS idx_lib_import_items_file ON library_import_items(file_id);