-- 0047：全文检索索引 file_id ↔ FTS rowid 映射（第 11 阶段性能修复）
-- library_search_fts.file_id 是 UNINDEXED 列，按 file_id 查询/更新/删除索引行会全表扫描（连 body 正文一起读），
-- 批量导入 2 万文件时单次同步耗时随已导入文件数线性增长，整体退化为 O(N²)。
-- 新增映射表按 rowid 精确定位索引行；已有索引行按 rowid 一次性回填。只新增表，不改动任何业务表。

CREATE TABLE IF NOT EXISTS library_search_ids (
  file_id TEXT PRIMARY KEY,
  fts_rowid INTEGER NOT NULL UNIQUE
);

INSERT OR REPLACE INTO library_search_ids (file_id, fts_rowid)
SELECT file_id, rowid FROM library_search_fts WHERE file_id IS NOT NULL AND file_id <> '';