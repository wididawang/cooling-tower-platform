-- 采购订单保存组件分组（顺序与显示名），只加列；老订单为空时按模板 13 组自动补
ALTER TABLE purchase_orders ADD COLUMN groups_json TEXT;
