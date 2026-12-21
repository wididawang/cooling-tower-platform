-- 0032：P1 生产执行闭环（板件清单 -> 切割批次 -> 组装核对 -> 项目时间线）
-- 只新增表与索引，不改动 0001-0031 的既有业务表、历史数据和计算口径。

CREATE TABLE IF NOT EXISTS part_revisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  revision_no TEXT NOT NULL,
  drawing_no TEXT,
  drawing_version TEXT,
  drawing_hash TEXT,
  source_type TEXT NOT NULL DEFAULT 'manual',
  source_file_path TEXT,
  source_file_hash TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed')),
  confirmed_by TEXT,
  confirmed_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, revision_no)
);
CREATE INDEX IF NOT EXISTS idx_part_revisions_project ON part_revisions(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS part_items (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES part_revisions(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  model_id TEXT,
  tower_model TEXT,
  drawing_no TEXT,
  drawing_version TEXT,
  drawing_hash TEXT,
  part_code TEXT NOT NULL,
  name TEXT NOT NULL,
  material TEXT,
  thickness_mm REAL,
  length_mm REAL,
  width_mm REAL,
  qty REAL NOT NULL DEFAULT 0 CHECK (qty >= 0),
  unit TEXT NOT NULL DEFAULT '件',
  note TEXT,
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'import')),
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (revision_id, part_code)
);
CREATE INDEX IF NOT EXISTS idx_part_items_revision ON part_items(revision_id);
CREATE INDEX IF NOT EXISTS idx_part_items_project ON part_items(project_id);
CREATE INDEX IF NOT EXISTS idx_part_items_model ON part_items(model_id);

CREATE TABLE IF NOT EXISTS cutting_batches (
  id TEXT PRIMARY KEY,
  batch_no TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL,
  revision_id TEXT NOT NULL REFERENCES part_revisions(id),
  planned_date TEXT,
  owner TEXT,
  equipment TEXT,
  workstation TEXT,
  material_lot TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'completed', 'cancelled')),
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cutting_batches_project ON cutting_batches(project_id, planned_date);

CREATE TABLE IF NOT EXISTS cutting_batch_items (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES cutting_batches(id) ON DELETE CASCADE,
  part_item_id TEXT NOT NULL REFERENCES part_items(id),
  planned_qty REAL NOT NULL CHECK (planned_qty > 0),
  completed_qty REAL NOT NULL DEFAULT 0 CHECK (completed_qty >= 0),
  scrapped_qty REAL NOT NULL DEFAULT 0 CHECK (scrapped_qty >= 0),
  reworked_qty REAL NOT NULL DEFAULT 0 CHECK (reworked_qty >= 0),
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (batch_id, part_item_id)
);
CREATE INDEX IF NOT EXISTS idx_cutting_batch_items_batch ON cutting_batch_items(batch_id);

CREATE TABLE IF NOT EXISTS cutting_files (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES cutting_batches(id) ON DELETE CASCADE,
  file_type TEXT,
  file_path TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  file_version TEXT,
  note TEXT,
  changed_flag INTEGER NOT NULL DEFAULT 0,
  last_checked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cutting_files_batch ON cutting_files(batch_id);

CREATE TABLE IF NOT EXISTS cutting_results (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES cutting_batches(id) ON DELETE CASCADE,
  part_item_id TEXT NOT NULL REFERENCES part_items(id),
  plan_qty REAL NOT NULL,
  completed_qty REAL NOT NULL CHECK (completed_qty >= 0),
  scrapped_qty REAL NOT NULL DEFAULT 0 CHECK (scrapped_qty >= 0),
  reworked_qty REAL NOT NULL DEFAULT 0 CHECK (reworked_qty >= 0),
  reason TEXT,
  operator TEXT,
  attachment_path TEXT,
  operated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cutting_results_batch ON cutting_results(batch_id, operated_at DESC);

CREATE TABLE IF NOT EXISTS assembly_templates (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assembly_templates_project ON assembly_templates(project_id);

CREATE TABLE IF NOT EXISTS assembly_template_items (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES assembly_templates(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assembly_template_items_template ON assembly_template_items(template_id, sort_order);

CREATE TABLE IF NOT EXISTS assembly_records (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL UNIQUE REFERENCES cutting_batches(id),
  project_id TEXT NOT NULL,
  template_id TEXT REFERENCES assembly_templates(id),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'waived')),
  owner TEXT,
  note TEXT,
  completed_at TEXT,
  signoff_name TEXT,
  signoff_at TEXT,
  waived_by TEXT,
  waive_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assembly_records_project ON assembly_records(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS assembly_items (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES assembly_records(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1,
  result TEXT NOT NULL DEFAULT 'pending' CHECK (result IN ('pending', 'pass', 'fail', 'waived')),
  note TEXT,
  photo_path TEXT,
  checked_by TEXT,
  checked_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assembly_items_record ON assembly_items(record_id, sort_order);

CREATE TABLE IF NOT EXISTS production_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  operator TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_production_events_project ON production_events(project_id, created_at DESC);