-- 0034：采购收货幂等/部分冲销、通知同步日志、技术资料版本与全文索引
-- 只加列/加表，不改动历史回执、库存流水和原有文档文件。

ALTER TABLE purchase_receipts ADD COLUMN idempotency_key TEXT;
ALTER TABLE purchase_receipts ADD COLUMN reversed_qty REAL NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_receipts_idempotency
  ON purchase_receipts(idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS purchase_receipt_reversals (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL REFERENCES purchase_receipts(id) ON DELETE CASCADE,
  qty REAL NOT NULL CHECK (qty > 0),
  reason TEXT,
  reversed_by TEXT,
  inventory_movement_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_purchase_receipt_reversals_receipt ON purchase_receipt_reversals(receipt_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notification_sync_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
  created_count INTEGER NOT NULL DEFAULT 0,
  total_count INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  duration_ms INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notification_sync_logs_time ON notification_sync_logs(created_at DESC);

ALTER TABLE technical_documents ADD COLUMN revision_no INTEGER NOT NULL DEFAULT 1;
ALTER TABLE technical_documents ADD COLUMN supersedes_id INTEGER;
ALTER TABLE technical_documents ADD COLUMN effective_date TEXT;
ALTER TABLE technical_documents ADD COLUMN expired_date TEXT;
ALTER TABLE technical_documents ADD COLUMN scope_type TEXT NOT NULL DEFAULT 'all';
ALTER TABLE technical_documents ADD COLUMN scope_ref TEXT;
ALTER TABLE technical_documents ADD COLUMN content_hash TEXT;
ALTER TABLE technical_documents ADD COLUMN fulltext_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE technical_documents ADD COLUMN fulltext_error TEXT;
ALTER TABLE technical_documents ADD COLUMN fulltext_indexed_at TEXT;
CREATE INDEX IF NOT EXISTS idx_technical_documents_supersedes ON technical_documents(supersedes_id);

CREATE VIRTUAL TABLE IF NOT EXISTS document_fts USING fts5(
  doc_id UNINDEXED,
  title,
  doc_code,
  product_model,
  content,
  tokenize = 'trigram'
);

CREATE TABLE IF NOT EXISTS document_index_jobs (
  id TEXT PRIMARY KEY,
  document_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  error TEXT,
  started_at TEXT,
  finished_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_document_index_jobs_doc ON document_index_jobs(document_id, created_at DESC);