-- 0033：型号合并批次审计与回滚支持（只新增表，不改历史数据）
CREATE TABLE IF NOT EXISTS model_merge_batches (
  id TEXT PRIMARY KEY,
  from_model_id TEXT NOT NULL,
  from_model_code TEXT NOT NULL,
  to_model_id TEXT NOT NULL,
  to_model_code TEXT NOT NULL,
  operator TEXT,
  rolled_back_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_model_merge_batches_time ON model_merge_batches(created_at DESC);

CREATE TABLE IF NOT EXISTS model_merge_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL REFERENCES model_merge_batches(id) ON DELETE CASCADE,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  old_model_id TEXT,
  new_model_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_model_merge_items_batch ON model_merge_items(batch_id);

CREATE TABLE IF NOT EXISTS model_merge_aliases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL REFERENCES model_merge_batches(id) ON DELETE CASCADE,
  alias_id TEXT NOT NULL,
  old_model_id TEXT NOT NULL,
  new_model_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_model_merge_aliases_batch ON model_merge_aliases(batch_id);