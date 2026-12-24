-- 0045：资料库全文检索索引（第 9.2 阶段）
-- 仅新增 FTS5 trigram 虚拟表作为可重建的派生检索索引：不改动任何旧表、不删除任何历史数据。
-- 索引内容来自 library_files / library_folders / library_file_contents 与 derived 解析文本；
-- 索引缺失或损坏时可随时清空并从上述原始数据重建，不影响受管文件与数据库业务记录。
-- 使用 trigram 分词：支持中文/英文任意子串检索（3 个字符及以上走 MATCH，更短关键词由查询层回退 LIKE）。
CREATE VIRTUAL TABLE IF NOT EXISTS library_search_fts USING fts5(
  file_id UNINDEXED,
  version_checksum UNINDEXED,
  name,
  folder_names,
  extension,
  meta,
  body,
  tokenize = 'trigram'
);