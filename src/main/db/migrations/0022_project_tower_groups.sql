-- 0022：项目塔型分组（闭式塔 / 开式塔 / 其他），只加一列 JSON，不拆表、不回填老数据。
ALTER TABLE projects ADD COLUMN tower_groups TEXT;
