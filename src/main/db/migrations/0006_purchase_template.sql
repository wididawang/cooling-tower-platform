-- 采购订单补模板抬头字段（发货日期/地址/电话/下单日期），只加列
ALTER TABLE purchase_orders ADD COLUMN ship_date TEXT;
ALTER TABLE purchase_orders ADD COLUMN ship_address TEXT;
ALTER TABLE purchase_orders ADD COLUMN contact_phone TEXT;
ALTER TABLE purchase_orders ADD COLUMN order_date TEXT;
