-- 订单明细里的喷淋水泵也统一成「台」，历史订单一起改，只动单位不动数量
UPDATE purchase_items
SET unit = '台'
WHERE category = '喷淋水泵'
  AND unit <> '台';
