-- 记下这份草稿是按几台算出来的。
-- 台数在抬头改了、但没重新生成时，界面要能提醒“数量还是按老台数算的”，不能再让用户自己发现。
ALTER TABLE purchase_orders ADD COLUMN draft_tower_qty INTEGER;
