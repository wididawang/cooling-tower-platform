-- 资料库支持用户自定义多个来源目录：记住每个文件属于哪个来源目录，
-- 并从可解析的文件里抽出内容摘要/关键词，供检索和界面展示
ALTER TABLE library_files ADD COLUMN root TEXT NOT NULL DEFAULT '';
ALTER TABLE library_files ADD COLUMN summary TEXT;
ALTER TABLE library_files ADD COLUMN keywords TEXT;

CREATE INDEX IF NOT EXISTS idx_library_files_root ON library_files(root);
