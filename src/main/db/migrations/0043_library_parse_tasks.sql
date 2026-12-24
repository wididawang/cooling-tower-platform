-- 0043：资料库异步解析任务状态与文件版本关联
-- 旧 library_file_contents.status 的 CHECK 只有 pending/ready/failed/unsupported，
-- 第 4 阶段需要 pending/processing/completed/failed/unsupported，并把解析结果明确绑定到具体文件版本。
-- SQLite 不能直接修改 CHECK 约束，这里在事务内重建表，旧数据一条不删：ready -> completed。

CREATE TABLE library_file_contents_new (
  file_id TEXT PRIMARY KEY REFERENCES library_files(id) ON DELETE CASCADE,
  file_version_id TEXT REFERENCES library_file_versions(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  checksum TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'unsupported')),
  parser TEXT,
  derived_key TEXT,
  char_count INTEGER,
  error_message TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  started_at TEXT,
  completed_at TEXT,
  parsed_at TEXT,
  updated_at TEXT NOT NULL
);

INSERT INTO library_file_contents_new (
  file_id, file_version_id, version_number, checksum, status, parser, derived_key,
  char_count, error_message, attempt_count, started_at, completed_at, parsed_at, updated_at
)
SELECT
  c.file_id,
  (
    SELECT v.id FROM library_file_versions v
    WHERE v.file_id = c.file_id AND v.checksum = c.checksum
    ORDER BY v.version_number DESC LIMIT 1
  ),
  COALESCE(
    (
      SELECT v.version_number FROM library_file_versions v
      WHERE v.file_id = c.file_id AND v.checksum = c.checksum
      ORDER BY v.version_number DESC LIMIT 1
    ),
    1
  ),
  c.checksum,
  CASE c.status WHEN 'ready' THEN 'completed' ELSE c.status END,
  c.parser,
  c.derived_key,
  c.char_count,
  c.error_message,
  CASE WHEN c.status IN ('ready', 'completed', 'failed', 'unsupported') THEN 1 ELSE 0 END,
  NULL,
  CASE WHEN c.status IN ('ready', 'completed') THEN COALESCE(c.parsed_at, c.updated_at) ELSE NULL END,
  c.parsed_at,
  c.updated_at
FROM library_file_contents c;

DROP TABLE library_file_contents;
ALTER TABLE library_file_contents_new RENAME TO library_file_contents;

CREATE INDEX IF NOT EXISTS idx_lib_file_contents_status ON library_file_contents(status);
CREATE INDEX IF NOT EXISTS idx_lib_file_contents_version ON library_file_contents(file_version_id);
CREATE INDEX IF NOT EXISTS idx_lib_files_name ON library_files(name);