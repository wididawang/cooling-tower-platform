-- 0049：待审核通道（豆包数据进门闸门）—— 非破坏性，只加表/加列/加索引
--
-- 裁决依据：订单自动化流水线设计（2026-12-26）：豆包只产出待审核数据，不直接进
-- 权威源；校验通过先落 material_import_staging（批次状态 pending），Joseph/呆呆
-- 看差异报告拍板后 approve 才同事务写入 materials 并写 audit_events 留痕。
--
-- 本迁移不删、不改任何存量数据：
--   material_import_batches   导入批次（来源/型号/状态/审核信息）
--   material_import_staging   暂存行（校验通过的豆包物料行 + 原始 JSON）
--   materials.import_batch_id / source_ref   入库行回溯到批次与来源
--   audit_events.batch_id                    审计事件回溯到批次
--   order_file_snapshots.file_id / file_size 图纸快照回溯到资料库文件与体积
-- 全部新列可空，存量行保持 NULL，语义为「非本通道产生 / 未登记」。

CREATE TABLE IF NOT EXISTS material_import_batches (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL DEFAULT 'doubao',       -- 数据来源，如 doubao（豆包整理）
  model_code TEXT NOT NULL,                    -- 型号展示写法，如 KBL-250T（去空格）
  model_id TEXT REFERENCES tower_models(id) ON DELETE SET NULL,
  tower_kind TEXT,                             -- open 开式 / closed 闭式，可空（approve 建卡时用）
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'applied')),
  note TEXT,                                   -- 批次备注 / 审核备注
  created_at TEXT NOT NULL,
  reviewed_at TEXT,                            -- 审核（approve/reject）时间
  reviewed_by TEXT,                            -- 审核人
  applied_at TEXT                              -- 入库完成时间（status=applied 时）
);
CREATE INDEX IF NOT EXISTS idx_material_import_batches_status
  ON material_import_batches(status, created_at);
CREATE INDEX IF NOT EXISTS idx_material_import_batches_model
  ON material_import_batches(model_code);

CREATE TABLE IF NOT EXISTS material_import_staging (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES material_import_batches(id) ON DELETE CASCADE,
  row_no INTEGER NOT NULL,                     -- 批次内行号，从 1 起
  category TEXT NOT NULL,                      -- 组件分类（已归一）
  name TEXT,                                   -- 物料名，可空（入库时以分类兜底）
  spec TEXT NOT NULL,                          -- 规格
  qty_per_tower REAL,                          -- 单台用量；留空为 NULL 且 qty_blank=1
  qty_blank INTEGER NOT NULL DEFAULT 0,        -- 1 = 原文无量、明确留空待人工确认
  unit TEXT NOT NULL DEFAULT '',
  note TEXT,
  source_ref TEXT NOT NULL,                    -- 来源引用：来源文件 + 页码/位置
  confidence TEXT,                             -- 置信度：高 / 中 / 低
  raw_json TEXT NOT NULL,                      -- 豆包原始行 JSON，原样保留可追溯
  created_at TEXT NOT NULL,
  UNIQUE (batch_id, row_no),
  CHECK (
    (qty_per_tower IS NULL AND qty_blank = 1)
    OR (qty_per_tower IS NOT NULL AND qty_per_tower > 0 AND qty_blank = 0)
  )
);
CREATE INDEX IF NOT EXISTS idx_material_import_staging_batch
  ON material_import_staging(batch_id, row_no);

ALTER TABLE materials ADD COLUMN import_batch_id TEXT;
ALTER TABLE materials ADD COLUMN source_ref TEXT;
CREATE INDEX IF NOT EXISTS idx_materials_import_batch ON materials(import_batch_id);

ALTER TABLE audit_events ADD COLUMN batch_id TEXT;
CREATE INDEX IF NOT EXISTS idx_audit_events_batch ON audit_events(batch_id);

ALTER TABLE order_file_snapshots ADD COLUMN file_id TEXT;
ALTER TABLE order_file_snapshots ADD COLUMN file_size INTEGER;
