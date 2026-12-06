-- 喷淋水泵按台计：历史录入里被写成「张 / 件」的统一成台
UPDATE materials
SET unit = '台',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE category = '喷淋水泵'
  AND unit <> '台';
