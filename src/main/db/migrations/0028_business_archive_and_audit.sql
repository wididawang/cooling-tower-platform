-- 0028：业务归档与审计。只加列/加表，不删除、不重写历史业务记录。
ALTER TABLE suppliers ADD COLUMN deleted_at TEXT;
ALTER TABLE supplier_quotes ADD COLUMN deleted_at TEXT;
ALTER TABLE purchase_trackings ADD COLUMN deleted_at TEXT;
ALTER TABLE project_milestones ADD COLUMN deleted_at TEXT;
ALTER TABLE project_deliverables ADD COLUMN deleted_at TEXT;
ALTER TABLE customer_requirements ADD COLUMN deleted_at TEXT;
ALTER TABLE quality_inspections ADD COLUMN deleted_at TEXT;
ALTER TABLE after_sales_equipment ADD COLUMN deleted_at TEXT;
ALTER TABLE after_sales_work_orders ADD COLUMN deleted_at TEXT;

CREATE INDEX IF NOT EXISTS idx_suppliers_deleted ON suppliers(deleted_at);
CREATE INDEX IF NOT EXISTS idx_supplier_quotes_deleted ON supplier_quotes(deleted_at);
CREATE INDEX IF NOT EXISTS idx_purchase_trackings_deleted ON purchase_trackings(deleted_at);
CREATE INDEX IF NOT EXISTS idx_milestones_deleted ON project_milestones(deleted_at);
CREATE INDEX IF NOT EXISTS idx_deliverables_deleted ON project_deliverables(deleted_at);
CREATE INDEX IF NOT EXISTS idx_requirements_deleted ON customer_requirements(deleted_at);
CREATE INDEX IF NOT EXISTS idx_quality_inspections_deleted ON quality_inspections(deleted_at);
CREATE INDEX IF NOT EXISTS idx_after_sales_equipment_deleted ON after_sales_equipment(deleted_at);
CREATE INDEX IF NOT EXISTS idx_after_sales_work_orders_deleted ON after_sales_work_orders(deleted_at);

-- 统一审计事件：记录谁在哪个模块对哪条业务记录做了什么；before/after 只存变更字段摘要
CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  changed_fields TEXT,
  before_json TEXT,
  after_json TEXT,
  source_module TEXT NOT NULL,
  operator TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_events_entity ON audit_events(entity_type, entity_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_events_time ON audit_events(created_at);
-- 型号主数据关联列（只加列，原文本保留不变）
ALTER TABLE cooling_products ADD COLUMN model_id TEXT;
ALTER TABLE technical_documents ADD COLUMN model_id TEXT;
CREATE INDEX IF NOT EXISTS idx_cooling_products_model_id ON cooling_products(model_id);
CREATE INDEX IF NOT EXISTS idx_technical_documents_model_id ON technical_documents(model_id);
