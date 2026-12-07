-- 项目软删除时会把编号改成「原编号#删除<时间戳>」释放编号；
-- 记住原编号，从最近删除恢复时尽量改回去。
ALTER TABLE projects ADD COLUMN original_code TEXT;
