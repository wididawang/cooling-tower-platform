-- 单台用料自定义排序：sort_order 小的在前；全是 0（没调过顺序）时按分类+规格兜底排序
ALTER TABLE materials ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;