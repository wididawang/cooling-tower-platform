-- 0035：技术资料生命周期状态与版本质量补充（只加列，不改历史数据）
ALTER TABLE technical_documents ADD COLUMN doc_status TEXT NOT NULL DEFAULT 'effective';
UPDATE technical_documents SET doc_status = CASE WHEN status = 'void' THEN 'void' ELSE 'effective' END;
CREATE INDEX IF NOT EXISTS idx_technical_documents_doc_status ON technical_documents(doc_status, category);