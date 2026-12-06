-- 每张单台用料卡自己记住分类顺序（JSON 数组），拖动分类后整组换位置
ALTER TABLE material_cards ADD COLUMN category_order TEXT;
