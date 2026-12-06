-- 单台用料卡片：一个塔型一张卡，卡里放这套塔单台要用的物料（数量仍然落在 materials 表）
CREATE TABLE IF NOT EXISTS material_cards (
  id TEXT PRIMARY KEY,
  tower_model TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_material_cards_model ON material_cards(tower_model);

-- 已经把用量录进去的塔型，先自动补一张卡，打开页面就能看到
INSERT OR IGNORE INTO material_cards (id, tower_model, note, created_at, updated_at)
SELECT lower(hex(randomblob(16))), tower_model, NULL,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (SELECT DISTINCT tower_model FROM materials WHERE tower_model <> '');
