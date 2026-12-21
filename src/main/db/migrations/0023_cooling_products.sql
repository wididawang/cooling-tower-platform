-- 0023：冷却设备产品技术档案。导入的数据独立存储，不改动现有塔型别名、采购或用料表。
CREATE TABLE IF NOT EXISTS cooling_products (
  product_code TEXT PRIMARY KEY,
  model_label TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '闭式横流塔',
  nominal_tonnage REAL NOT NULL,
  cooling_capacity TEXT,
  coil_group_count REAL,
  coil_diameter_mm REAL,
  long_pipe_length_mm REAL,
  short_pipe_length_mm REAL,
  coil_pipe_count REAL,
  single_row_pipe_count REAL,
  elbow_spec TEXT,
  elbow_count REAL,
  long_heat_area_m2 REAL,
  short_heat_area_m2 REAL,
  elbow_heat_area_m2 REAL,
  actual_total_heat_area_m2 REAL,
  actual_area_per_ton_m2 REAL,
  formula_heat_area_m2 REAL,
  outer_dimensions TEXT,
  auxiliary_dimensions TEXT,
  spray_pump TEXT,
  fan TEXT,
  filler_dimensions TEXT,
  filler_quantity REAL,
  spray_head_count REAL,
  pvc_board_dimensions TEXT,
  pvc_board_quantity REAL,
  note TEXT,
  source_file TEXT,
  source_sheet TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cooling_products_tonnage ON cooling_products(nominal_tonnage);
CREATE INDEX IF NOT EXISTS idx_cooling_products_model ON cooling_products(model_label);
CREATE INDEX IF NOT EXISTS idx_cooling_products_category ON cooling_products(category);

-- 首批产品档案来自用户提供的「闭式横流塔典型产品参数表.xlsx」；只在首次迁移时插入，不覆盖后续人工维护。
INSERT OR IGNORE INTO cooling_products (product_code, model_label, category, nominal_tonnage, cooling_capacity, coil_group_count, coil_diameter_mm, long_pipe_length_mm, short_pipe_length_mm, coil_pipe_count, single_row_pipe_count, elbow_spec, elbow_count, long_heat_area_m2, short_heat_area_m2, elbow_heat_area_m2, actual_total_heat_area_m2, actual_area_per_ton_m2, formula_heat_area_m2, outer_dimensions, auxiliary_dimensions, spray_pump, fan, filler_dimensions, filler_quantity, spray_head_count, pvc_board_dimensions, pvc_board_quantity, note, source_file, source_sheet, created_at, updated_at) VALUES
('KLD-CCT-10-100T', '10#', '闭式横流塔', 100, '50W', 3, 22, 2550, 2430, 156, 26, 'Φ22*60', 234, 27.480024, 26.1868464, 1.616472, 55.2833424, 0.552833424, 40, '3300*1970*3000', '1000*2000*2000', '2.2kw，44.8m³/h，10m', '8#，2.2kw，2台', '915*1030', 160, 28, '1035*278mm', 6, NULL, '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-15-150T', '15#', '闭式横流塔', 150, '75W', 3, 22, 2650, 2550, 162, 27, 'Φ22*60', 243, 29.656044, 28.536948, 1.678644, 59.871636, 0.39914424, 60, '3400*2250*3402', '2000*2000*2000', '4kw，89m³/h，10m', '8#，2.2kw，3台', '915*1224', 160, 56, NULL, NULL, '原表未填：PVC板尺寸、PVC板数量', '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-20-200T', '20#', '闭式横流塔', 200, '100W', 3, 22, 3450, 3350, 168, 28, 'Φ22*60', 252, 40.038768, 38.878224, 1.740816, 80.657808, 0.40328904, 80, '4240*2250*3755', '2000*2000*2000', '4kw，89m³/h，10m', '10#，3kw，3台', '915*1442', 200, 56, '1080*293mm', 9, NULL, '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-25-250T', '25#', '闭式横流塔', 250, '125W', 3, 22, 4050, 3950, 180, 30, 'Φ22*60', 270, 50.35932, 49.11588, 1.86516, 101.34036, 0.40536144, 100, '4820*2250*3808', '2000*2000*2500', '5.5kw，100m³/h，12.5m', '11#，3kw，3台', '915*1442', 230, 62, NULL, NULL, '原表未填：PVC板尺寸、PVC板数量', '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-30-300T', '30#', '闭式横流塔', 300, '150W', 3, 25, 5040, 4950, 150, 25, 'Φ25*76', 225, 59.346, 58.28625, 2.649375, 120.281625, 0.40093875, 120, '5820*2250*4168', '2000*2000*2500', '7.5kw，143m³/h，10m', '11#，3kw，4台', '915*1648', 280, 87, '1070*310mm', 12, NULL, '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-35-350T', '35#', '闭式横流塔', 350, '175W', 4, 25, 5040, 4950, 176, 22, 'Φ25*76', 264, 69.63264, 68.3892, 3.1086, 141.13044, 0.4032298285714285, 140, '5820*2250*4402', '2000*2000*2500', '7.5kw，143m³/h，10m', '11#，4kw，4台', '915*1648', 280, 87, NULL, NULL, '原表未填：PVC板尺寸、PVC板数量', '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-40-400T', '40#', '闭式横流塔', 400, '200W', 4, 25, 5040, 4950, 200, 25, 'Φ25*76', 300, 79.128, 77.715, 3.5325, 160.3755, 0.40093875, 160, '5820*2250*4402', '2000*2000*3000', '7.5kw，143m³/h，10m', '11#，4kw，4台', '915*1648', 280, 87, '1070*310mm', 16, NULL, '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-40-450T', '40#', '闭式横流塔', 450, '225W', 4, 25, 5040, 4950, 224, 28, 'Φ25*76', 336, 88.62336, 87.0408, 3.9564, 179.62056, 0.3991568, 180, '5820*2250*4402', '2000*2000*3000', '7.5kw，143m³/h，10m', '11#，4kw，4台', '915*1648', 280, 87, NULL, NULL, '与 40#（400T）同壳：外形尺寸、辅机尺寸、喷淋泵、风机、填料、喷淋头同 400T；原表未填：PVC板尺寸、PVC板数量', '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-50-500T', '50#', '闭式横流塔', 500, '250W', 4, 25, 6450, 6350, 200, 25, 'Φ25*76', 300, 101.265, 99.695, 3.5325, 204.4925, 0.408985, 200, '7320*2250*4722', '3000*2000*3500', '7.5kw，286m³/h，5m', '11#，4kw，5台', '915*1854', 368, NULL, NULL, NULL, '原表未填：喷淋头数量、PVC板尺寸、PVC板数量', '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-50-B-500T', '50#-B', '闭式横流塔', 500, '250W', 6, 25, 5450, 5350, 228, 19, 'Φ25*76', 342, 97.5441, 95.7543, 4.02705, 197.32545, 0.3946509, 200, '6240*2990*4212', '3000*2000*3500', '5.5kw，100m³/h，12.5m,2台', '11#，5.5kw，4台', '915*1854', 580, NULL, NULL, NULL, '与 60# 同壳、同泵、同风机、同填料；辅机尺寸原表为 3000*2000*3500；原表未填：喷淋头数量、PVC板尺寸、PVC板数量', '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-60-600T', '60#', '闭式横流塔', 600, '300W', 6, 25, 5450, 5350, 312, 26, 'Φ25*76', 468, 133.4814, 131.0322, 5.5107, 270.0243, 0.4500405, 240, '6240*2990*4212', '3200*2000*3500', '5.5kw，100m³/h，12.5m,2台', '11#，5.5kw，4台', '915*1854', 580, NULL, NULL, NULL, '与 50#-B 同壳、同泵、同风机、同填料；原表未填：喷淋头数量、PVC板尺寸、PVC板数量', '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z'),
('KLD-CCT-80-800T', '80#', '闭式横流塔', 800, '400W', 8, 25, 7800, 7700, 432, 27, 'Φ25*76', 648, 264.5136, 261.1224, 7.6302, 533.2662, 0.66658275, 320, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, '原表未填：外形尺寸、辅机尺寸、喷淋泵、风机、填料尺寸、填料数量、喷淋头数量、PVC板尺寸、PVC板数量', '闭式横流塔典型产品参数表.xlsx', '典型产品参数', '2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z');
