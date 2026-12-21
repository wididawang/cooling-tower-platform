-- 0027: V0.9.3/V1.0 日常工作中心补全与业务闭环 MVP
-- 只新增表与索引，不改动 0001-0026 的业务表、字段、历史数据与原有计算规则
-- 通知中心、收藏/最近、收件箱附件
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'system'
    CHECK (kind IN ('task', 'purchase', 'inventory', 'quality', 'service', 'milestone', 'system')),
  title TEXT NOT NULL,
  body TEXT,
  source_module TEXT,
  source_ref TEXT,
  route TEXT,
  dedupe_key TEXT NOT NULL UNIQUE,
  is_read INTEGER NOT NULL DEFAULT 0,
  muted INTEGER NOT NULL DEFAULT 0,
  snoozed_until TEXT,
  invalid INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications(muted, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_source ON notifications(source_module, source_ref);

CREATE TABLE IF NOT EXISTS inbox_attachments (
  id TEXT PRIMARY KEY,
  inbox_id TEXT NOT NULL REFERENCES inbox_items(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inbox_attachments_inbox ON inbox_attachments(inbox_id);

CREATE TABLE IF NOT EXISTS favorites (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  title TEXT NOT NULL,
  route TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_favorites_created ON favorites(created_at DESC);

CREATE TABLE IF NOT EXISTS recent_views (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  title TEXT NOT NULL,
  route TEXT NOT NULL,
  viewed_at TEXT NOT NULL,
  UNIQUE (entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_recent_views_time ON recent_views(viewed_at DESC);

-- P6-1 项目里程碑与交付清单
CREATE TABLE IF NOT EXISTS project_milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'in_progress', 'done', 'blocked')),
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
  risk_note TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_milestones_project ON project_milestones(project_id, sort_order);

CREATE TABLE IF NOT EXISTS project_deliverables (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'ready', 'delivered')),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deliverables_project ON project_deliverables(project_id);

-- P6-2 供应商、报价与采购跟踪
CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  contact TEXT,
  phone TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_name ON suppliers(name);

CREATE TABLE IF NOT EXISTS supplier_quotes (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  project_id TEXT,
  material_name TEXT NOT NULL,
  spec TEXT,
  qty REAL NOT NULL DEFAULT 0,
  unit TEXT,
  unit_price REAL,
  lead_days INTEGER,
  valid_until TEXT,
  is_selected INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_supplier_quotes_supplier ON supplier_quotes(supplier_id, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_trackings (
  id TEXT PRIMARY KEY,
  purchase_order_id TEXT,
  supplier_id TEXT,
  project_id TEXT,
  po_no TEXT,
  material_name TEXT NOT NULL,
  spec TEXT,
  ordered_qty REAL NOT NULL DEFAULT 0,
  received_qty REAL NOT NULL DEFAULT 0,
  unit TEXT,
  unit_price REAL,
  expected_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'partial', 'received', 'delayed', 'cancelled')),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_purchase_trackings_status ON purchase_trackings(status, expected_date);

-- P6-3 库存安全量、项目预留与盘点
CREATE TABLE IF NOT EXISTS inventory_safety (
  item_id TEXT PRIMARY KEY REFERENCES inventory_items(id) ON DELETE CASCADE,
  safety_qty REAL NOT NULL DEFAULT 0,
  location TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_reservations (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  project_id TEXT,
  qty REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'released', 'fulfilled')),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inventory_reservations_item ON inventory_reservations(item_id, status);
CREATE INDEX IF NOT EXISTS idx_inventory_reservations_project ON inventory_reservations(project_id, status);

CREATE TABLE IF NOT EXISTS inventory_stocktakes (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  system_qty REAL NOT NULL,
  counted_qty REAL NOT NULL,
  diff_qty REAL NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inventory_stocktakes_item ON inventory_stocktakes(item_id, created_at DESC);

-- P6-4 客户需求
CREATE TABLE IF NOT EXISTS customer_requirements (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  project_id TEXT,
  title TEXT NOT NULL,
  requirement_text TEXT,
  pending_params TEXT,
  technical_note TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'reviewing', 'confirmed', 'rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customer_requirements_status ON customer_requirements(status, updated_at DESC);

-- P6-5 质量检验 / 不合格 / 整改 / 复验 / 关闭
CREATE TABLE IF NOT EXISTS quality_inspections (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  title TEXT NOT NULL,
  standard_note TEXT,
  planned_date TEXT,
  measured_value TEXT,
  result_note TEXT,
  status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'in_progress', 'failed', 'rectifying', 'rechecking', 'closed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quality_inspections_status ON quality_inspections(status, planned_date);

CREATE TABLE IF NOT EXISTS quality_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inspection_id TEXT NOT NULL REFERENCES quality_inspections(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quality_events_inspection ON quality_events(inspection_id, created_at DESC);

-- P6-6 售后设备档案、工单与回访
CREATE TABLE IF NOT EXISTS after_sales_equipment (
  id TEXT PRIMARY KEY,
  customer_name TEXT NOT NULL,
  project_id TEXT,
  product_code TEXT,
  serial_no TEXT,
  installed_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_after_sales_equipment_project ON after_sales_equipment(project_id);

CREATE TABLE IF NOT EXISTS after_sales_work_orders (
  id TEXT PRIMARY KEY,
  equipment_id TEXT NOT NULL REFERENCES after_sales_equipment(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  issue TEXT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'reviewing', 'closed')),
  technician TEXT,
  parts_note TEXT,
  resolution TEXT,
  scheduled_date TEXT,
  revisit_due TEXT,
  revisit_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_after_sales_work_orders_status ON after_sales_work_orders(status, scheduled_date);

CREATE TABLE IF NOT EXISTS after_sales_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_order_id TEXT NOT NULL REFERENCES after_sales_work_orders(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_after_sales_events_order ON after_sales_events(work_order_id, created_at DESC);

-- P6-8 AI 助手草稿：只保存草稿与引用，不写入任何正式业务表
CREATE TABLE IF NOT EXISTS assistant_drafts (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  citations TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'adopted', 'discarded')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assistant_drafts_status ON assistant_drafts(status, created_at DESC);