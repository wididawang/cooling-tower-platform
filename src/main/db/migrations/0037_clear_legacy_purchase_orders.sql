-- 0037：清空 V3.0 旧采购订单（用户 2026-12-23 决定：旧单不要了，自己重新做）
-- 只清采购订单与采购明细（含回收站里的单）；用料卡、物料、产品档案、资料索引、库存流水都不动。
-- 迁移前框架会自动生成 pre-migrate-v35 备份，旧单数据在备份里仍可查。
DELETE FROM purchase_items;
DELETE FROM purchase_orders;