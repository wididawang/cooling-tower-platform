-- P1：附件"归档"需要软删标记与归档后路径；0001 建的 attachments 表没有这两列，只能新增，不改旧列
ALTER TABLE attachments ADD COLUMN deleted_at TEXT;
ALTER TABLE attachments ADD COLUMN archived_path TEXT;
CREATE INDEX IF NOT EXISTS idx_attachments_project_category ON attachments(project_id, category);
