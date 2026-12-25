#!/usr/bin/env node
// 同步派生数据（页面打开自动读取，不用再手动导入 JSON）：
//   data/towers.json     -> templates/data/towers-data.js  （采购清单页面内嵌数据）
//   templates/cad/*.dwg  -> templates/data/cad-drawings.js （CAD 图纸页面清单）
// 派生文件必须放在 templates/ 下面：Electron 的 lctera-skill:// 只映射 templates 目录，放外面会 404。
// 用法：在 skill 目录下执行  node tools/sync-data.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const p = (...a) => path.join(ROOT, ...a);
const OUT_DIR = p('templates', 'data');
fs.mkdirSync(OUT_DIR, { recursive: true });

function pad(n) { return String(n).padStart(2, '0'); }
function localISO(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

// 1) data/towers.json -> templates/data/towers-data.js
const towersRaw = fs.readFileSync(p('data', 'towers.json'), 'utf8');
const towers = JSON.parse(towersRaw); // 顺手校验 JSON 能不能解析
if (!towers || !Array.isArray(towers.towers) || !Array.isArray(towers.materialTemplates)) {
  throw new Error('data/towers.json 结构不对：需要 towers[] 和 materialTemplates[]');
}
const towerJs = '/* 自动生成，不要手改：源文件 data/towers.json，改完运行 node tools/sync-data.mjs */\n'
  + 'window.TOWER_LIBRARY_DATA = ' + JSON.stringify(towers, null, 2) + ';\n';
fs.writeFileSync(p('templates', 'data', 'towers-data.js'), towerJs, 'utf8');
console.log('templates/data/towers-data.js <-', towers.towers.length, '个塔型, updatedAt', towers.updatedAt);

// 2) templates/cad/*.dwg -> templates/data/cad-drawings.js
const cadDir = p('templates', 'cad');
const files = fs.existsSync(cadDir) ? fs.readdirSync(cadDir).filter((f) => /\.dwg$/i.test(f)) : [];
const items = files.map((file) => {
  const fullPath = path.join(cadDir, file);
  const st = fs.statSync(fullPath);
  const base = file.replace(/\.dwg$/i, '');
  const m = base.match(/^(KBL|KEDK)-(.+?)-(.+)$/i);
  if (!m) throw new Error('DWG 文件名不符合「KBL/KEDK-吨数-图纸名.dwg」：' + file);
  const brand = m[1].toUpperCase();
  return {
    file,
    model: brand + '-' + m[2],
    title: m[3],
    kind: brand === 'KEDK' ? '开塔' : '闭式',
    brand,
    size: st.size,
    mtime: localISO(st.mtime),
    absPath: path.resolve(fullPath),
  };
});
items.sort((a, b) => {
  if (a.brand !== b.brand) return a.brand === 'KBL' ? -1 : 1;
  const na = parseInt((a.model.match(/(\d+)T/i) || [0, '9999'])[1], 10);
  const nb = parseInt((b.model.match(/(\d+)T/i) || [0, '9999'])[1], 10);
  return na - nb || a.model.localeCompare(b.model, 'zh-Hans-CN');
});
const cadJs = '/* 自动生成，不要手改：源文件 templates/cad/*.dwg，改完运行 node tools/sync-data.mjs */\n'
  + 'window.CAD_DRAWINGS = ' + JSON.stringify(items, null, 2) + ';\n';
fs.writeFileSync(p('templates', 'data', 'cad-drawings.js'), cadJs, 'utf8');
console.log('templates/data/cad-drawings.js <-', items.length, '张图纸');