-- 资料库：直接索引 G:\lc 里的既有文件，不复制、不搬动
CREATE TABLE IF NOT EXISTS library_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  dir TEXT NOT NULL,
  name TEXT NOT NULL,
  ext TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  modified_at TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  category_source TEXT NOT NULL DEFAULT 'auto',
  scanned_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_library_files_path ON library_files(path);
CREATE INDEX IF NOT EXISTS idx_library_files_category ON library_files(category);
CREATE INDEX IF NOT EXISTS idx_library_files_dir ON library_files(dir);
CREATE INDEX IF NOT EXISTS idx_library_files_name ON library_files(name);

CREATE TABLE IF NOT EXISTS library_dirs (
  path TEXT PRIMARY KEY,
  parent TEXT NOT NULL,
  name TEXT NOT NULL,
  direct_files INTEGER NOT NULL DEFAULT 0,
  total_files INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_library_dirs_parent ON library_dirs(parent);
