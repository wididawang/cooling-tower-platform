import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 只读校验正式构建与冒烟构建没有串味：
 * - 正式 out/main 下所有 .js 不得出现全部冒烟开关标记（命中 0 次）
 * - 冒烟 out-smoke/main 下全部标记各至少出现 1 次
 * 可用参数指定待检查目录（例如打包后解出的 app.asar 目录）：
 *   node scripts/verify-build-isolation.mjs [outDir] [outSmokeDir]
 *   node scripts/verify-build-isolation.mjs --out <outDir> --out-smoke <outSmokeDir>
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
let outDir = path.join(root, 'out')
let smokeDir = path.join(root, 'out-smoke')

const args = process.argv.slice(2)
const positional = []
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i]
  if (arg === '--out') {
    outDir = path.resolve(args[++i] ?? '')
  } else if (arg === '--out-smoke') {
    smokeDir = path.resolve(args[++i] ?? '')
  } else if (arg.startsWith('--out=')) {
    outDir = path.resolve(arg.slice('--out='.length))
  } else if (arg.startsWith('--out-smoke=')) {
    smokeDir = path.resolve(arg.slice('--out-smoke='.length))
  } else if (arg.startsWith('--')) {
    console.error(`构建隔离校验失败：未知参数 ${arg}`)
    process.exit(1)
  } else {
    positional.push(arg)
  }
}
if (positional[0]) outDir = path.resolve(positional[0])
if (positional[1]) smokeDir = path.resolve(positional[1])

const markers = [
  'KELDE_SMOKE_EXPORT_DIR',
  'KELDE_CAPTURE_PLAN',
  'KELDE_BOOTSTRAP_DIR',
  'KELDE_SMOKE_IMPORT_FOLDER',
  'KELDE_SMOKE_OFFSITE_DIR',
  'KELDE_SMOKE_OFFSCREEN',
  'KELDE_SMOKE_MIGRATE_TARGET',
  'KELDE_SMOKE_RESTORE_CRASH_AT',
  'KELDE_SMOKE_LIBRARY_CRASH_AT'
]

function listJsFiles(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return null
  const files = []
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const target = path.join(current, entry.name)
      if (entry.isDirectory()) walk(target)
      else if (entry.isFile() && entry.name.endsWith('.js')) files.push(target)
    }
  }
  walk(dir)
  return files
}

function countInFiles(files, marker) {
  let count = 0
  for (const file of files) {
    const content = readFileSync(file, 'utf8')
    count += content.split(marker).length - 1
  }
  return count
}

const formalMain = path.join(outDir, 'main')
const smokeMain = path.join(smokeDir, 'main')
const formalFiles = listJsFiles(formalMain)
const smokeFiles = listJsFiles(smokeMain)

const checks = []
if (!formalFiles || formalFiles.length === 0) {
  checks.push({ label: `正式构建 ${formalMain}`, marker: '(全部标记)', ok: false, detail: `目录不存在或没有 .js 文件` })
} else {
  for (const marker of markers) {
    const count = countInFiles(formalFiles, marker)
    checks.push({
      label: `正式构建 ${formalMain}`,
      marker,
      ok: count === 0,
      detail: `命中 ${count} 次，期望 0 次`
    })
  }
}
if (!smokeFiles || smokeFiles.length === 0) {
  checks.push({ label: `冒烟构建 ${smokeMain}`, marker: '(全部标记)', ok: false, detail: `目录不存在或没有 .js 文件` })
} else {
  for (const marker of markers) {
    const count = countInFiles(smokeFiles, marker)
    checks.push({
      label: `冒烟构建 ${smokeMain}`,
      marker,
      ok: count >= 1,
      detail: `命中 ${count} 次，期望至少 1 次`
    })
  }
}

let failed = false
for (const check of checks) {
  if (check.ok) {
    console.log(`构建隔离校验通过：${check.label} ${check.marker} ${check.detail}`)
  } else {
    console.error(`构建隔离校验失败：${check.label} ${check.marker} ${check.detail}`)
    failed = true
  }
}
if (failed) process.exit(1)