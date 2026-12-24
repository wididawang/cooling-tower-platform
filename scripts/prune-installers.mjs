/**
 * 安装包保留规则（第 11B 阶段）：
 * - 每次构建 NSIS 安装包后执行，release/ 与 dl/ 各只保留最近 2 个版本的安装包（lctera-<version>-setup.exe）；
 * - 当前最新安装包自动同步一份到 dl/（用于对外分发/下载）；
 * - 只清理文件名符合 lctera-*-setup.exe 的旧版本安装包，不动其他产物。
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const KEEP = 2
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const releaseDir = path.join(root, 'release')
const dlDir = path.join(root, 'dl')
const INSTALLER = /^lctera-(\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?)-setup\.exe$/i

function versionParts(name) {
  const m = INSTALLER.exec(name)
  if (!m) return null
  const [main, suffix = ''] = m[1].split(/[-+]/)
  return { version: m[1], main: main.split('.').map(Number), suffix }
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if ((a.main[i] ?? 0) !== (b.main[i] ?? 0)) return (a.main[i] ?? 0) - (b.main[i] ?? 0)
  }
  if (a.suffix === b.suffix) return 0
  if (!a.suffix) return 1
  if (!b.suffix) return -1
  return a.suffix.localeCompare(b.suffix)
}

function listInstallers(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .map((name) => ({ name, meta: versionParts(name) }))
    .filter((item) => item.meta !== null)
    .sort((x, y) => compareVersions(y.meta, x.meta))
    .map((item) => item.name)
}

if (!existsSync(releaseDir)) {
  console.error('[prune-installers] release/ 不存在，未找到安装包；跳过清理')
  process.exit(1)
}
const releaseInstallers = listInstallers(releaseDir)
if (releaseInstallers.length === 0) {
  console.error('[prune-installers] release/ 中没有 lctera-*-setup.exe 安装包')
  process.exit(1)
}
mkdirSync(dlDir, { recursive: true })
const latest = releaseInstallers[0]
const latestRelease = path.join(releaseDir, latest)
const latestDl = path.join(dlDir, latest)
if (!existsSync(latestDl) || statSync(latestDl).size !== statSync(latestRelease).size) {
  copyFileSync(latestRelease, latestDl)
  console.log(`[prune-installers] 已同步最新安装包到 dl/：${latest}`)
}

for (const [label, dir] of [['release', releaseDir], ['dl', dlDir]]) {
  const installers = listInstallers(dir)
  const keep = installers.slice(0, KEEP)
  const remove = installers.slice(KEEP)
  for (const name of remove) rmSync(path.join(dir, name), { force: true })
  console.log(`[prune-installers] ${label}/ 保留 ${keep.length} 个：${keep.join('、') || '(无)'}${remove.length > 0 ? `；清理 ${remove.length} 个：${remove.join('、')}` : ''}`)
}