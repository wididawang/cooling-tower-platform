-- P0 初始化：一次建全业务表，界面本期只读写 projects / attachments / settings
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,             -- 客户简称-年月-流水，如 KLDE-2512-01
  name TEXT NOT NULL,
  customer TEXT,
  contract_no TEXT,
  tower_type TEXT,
  status TEXT NOT NULL DEFAULT '设计中',  -- 设计中/切割中/组装中/已交付/已暂停
  root_dir TEXT,                         -- 该项目资料的绝对目录
  remark TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  category TEXT NOT NULL,                -- contract/scheme/drawing3d/cad/excel/photo/other
  file_name TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  ext TEXT,
  size_bytes INTEGER,
  sha256 TEXT,
  rev TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS drawings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  drawing_no TEXT NOT NULL,
  name TEXT,
  rev TEXT,
  file_path TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS parts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  drawing_id TEXT,
  part_no TEXT NOT NULL,
  name TEXT NOT NULL,
  material TEXT,
  thickness_mm REAL,
  length_mm REAL,
  width_mm REAL,
  qty INTEGER NOT NULL DEFAULT 1,
  is_mirror INTEGER NOT NULL DEFAULT 0,
  remark TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS cut_batches (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  target_dir TEXT,
  file_count INTEGER,
  manifest_path TEXT,
  exported_at TEXT,
  remark TEXT,
  UNIQUE (project_id, batch_no),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bom_items (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  category TEXT,
  name TEXT NOT NULL,
  spec TEXT,
  material TEXT,
  unit TEXT,
  qty REAL NOT NULL DEFAULT 0,
  supplier TEXT,
  unit_price REAL,
  lead_time TEXT,
  arrive_status TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS assembly_checks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  batch_no TEXT,
  part_no TEXT,
  checked INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT,
  note TEXT,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status);
CREATE INDEX IF NOT EXISTS idx_attachments_project ON attachments(project_id);
CREATE INDEX IF NOT EXISTS idx_parts_project ON parts(project_id);
CREATE INDEX IF NOT EXISTS idx_bom_project ON bom_items(project_id);
CREATE INDEX IF NOT EXISTS idx_cut_project ON cut_batches(project_id);
