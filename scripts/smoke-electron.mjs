import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'

/**
 * Electron 冒烟：用隔离配置目录启动应用，按多分辨率截图计划逐页渲染，
 * 再走真实 IPC 触发三条台账导出（售后/质量/报表）并回读 xlsx 校验，检查通过后退出。
 * 带 --build 参数时先用 KELDE_SMOKE=1 构建冒烟产物到 out-smoke/（不碰正式 out/；导出直写仅冒烟产物有效，生产包照常弹保存框）。
 * 运行前需关闭正在运行的本机客户端（单实例锁）。
 * 设置 KELDE_SMOKE_EXE=<打包后的 exe 路径> 可对打包产物跑同一套冒烟（打包产物须为 KELDE_SMOKE=1 构建）。
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packagedExe = process.env.KELDE_SMOKE_EXE
const shouldBuild = process.argv.includes('--build') && !packagedExe
const smokeAppDir = path.join(root, 'out-smoke')

function runNode(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env, stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`命令失败（退出码 ${code}）：node ${args.join(' ')}`))
    })
  })
}

if (shouldBuild) {
  if (existsSync(smokeAppDir)) {
    try {
      rmSync(smokeAppDir, { recursive: true, force: true })
    } catch (error) {
      console.error(`清理 out-smoke 失败：${error instanceof Error ? error.message : String(error)}`)
      process.exit(1)
    }
  }
  const buildEnv = { ...process.env, KELDE_SMOKE: '1' }
  delete buildEnv.ELECTRON_RUN_AS_NODE
  const electronViteBin = path.join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
  await runNode([electronViteBin, 'build'], buildEnv)
  await runNode([path.join(root, 'scripts', 'build-vendor.mjs')], buildEnv)
  // out-smoke 作为独立 app 目录启动：补一份入口 package.json，并把迁移 SQL 放到主进程可探测的 migrations 目录
  writeFileSync(
    path.join(smokeAppDir, 'package.json'),
    JSON.stringify({ name: 'cooling-platform-smoke', version: '0.0.0-smoke', private: true, main: 'main/index.js' }, null, 2),
    'utf8'
  )
  // 逐文件复制迁移 SQL，不用 fs.cpSync（Windows 上 Node 22.23.2 递归复制目录会崩溃）
  const migrationsSrc = path.join(root, 'src', 'main', 'db', 'migrations')
  const migrationsDest = path.join(smokeAppDir, 'main', 'migrations')
  mkdirSync(migrationsDest, { recursive: true })
  for (const file of readdirSync(migrationsSrc)) copyFileSync(path.join(migrationsSrc, file), path.join(migrationsDest, file))
}
const base = process.env.KELDE_SMOKE_DIR || (process.platform === 'win32' && existsSync('D:/_ai_temp') ? 'D:/_ai_temp' : tmpdir())
const runDir = path.join(base, `kelde-smoke-${Date.now()}`)
const profileDir = path.join(runDir, 'profile')
const shotsDir = path.join(runDir, 'shots')
const dataDir = path.join(runDir, 'data')
const exportsDir = path.join(runDir, 'exports')
for (const dir of [profileDir, shotsDir, dataDir, exportsDir, path.join(runDir, 'backup'), path.join(runDir, 'temp'), path.join(runDir, 'root'), path.join(runDir, 'lib'), path.join(runDir, 'purchase'), path.join(runDir, 'inventory'), path.join(runDir, 'cad')]) {
  mkdirSync(dir, { recursive: true })
}
writeFileSync(
  path.join(profileDir, 'bootstrap-storage.json'),
  JSON.stringify(
    {
      profileVersion: 1,
      mode: 'custom',
      createdAt: new Date().toISOString(),
      dbPath: path.join(dataDir, 'app.db'),
      dataDir,
      backupDir: path.join(runDir, 'backup'),
      tempDir: path.join(runDir, 'temp'),
      defaultRootDir: path.join(runDir, 'root'),
      defaultLibraryRoot: path.join(runDir, 'lib'),
      defaultPurchaseDir: path.join(runDir, 'purchase'),
      defaultInventoryDir: path.join(runDir, 'inventory'),
      defaultCadDir: path.join(runDir, 'cad')
    },
    null,
    2
  ),
  'utf8'
)

// 真实走渲染层 → preload → IPC → 主进程 → vendor ExcelJS 落盘；失败时让 executeJavaScript 抛错使冒烟失败
const exportJs = (call) =>
  `(async () => { const r = await window.api.${call}; if (!r || !r.ok || !r.data || !r.data.file) throw new Error('导出失败：' + JSON.stringify(r)); return true })()`

const exportChecks = [
  { name: '08-export-aftersales', hash: '#/aftersales', prefix: '科尔德售后服务台账', sheets: ['汇总', '设备档案', '服务工单'], call: 'business.afterSales.exportExcel({})' },
  { name: '09-export-quality', hash: '#/quality', prefix: '科尔德质量检验台账', sheets: ['汇总', '检验记录'], call: 'business.quality.exportExcel({})' },
  { name: '10-export-report', hash: '#/reports', prefix: '科尔德运营报表', sheets: ['口径说明'], call: 'business.reports.exportExcel({})' }
]

const steps = [
  { name: '01-home', hash: '#/', width: 1600, height: 900, waitMs: 2600, js: "localStorage.setItem('kelde.onboarding.v1','done');location.reload();true" },
  { name: '02-models-1440', hash: '#/models', width: 1440, height: 900, waitMs: 2400 },
  { name: '03-reports-1366', hash: '#/reports', width: 1366, height: 768, waitMs: 2600 },
  { name: '04-suppliers-tracking', hash: '#/suppliers?tab=tracking', width: 1600, height: 900, waitMs: 2400 },
  { name: '05-notifications', hash: '#/notifications', width: 1600, height: 900, waitMs: 2400 },
  { name: '06-archive', hash: '#/archive', width: 1600, height: 900, waitMs: 2400 },
  { name: '07-inventory-safety', hash: '#/inventory-safety', width: 1366, height: 768, waitMs: 2400 },
  ...exportChecks.map((item) => ({ name: item.name, hash: item.hash, width: 1366, height: 768, waitMs: 1200, js: exportJs(item.call) }))
]
const planPath = path.join(runDir, 'plan.json')
writeFileSync(planPath, JSON.stringify({ outDir: shotsDir, steps }, null, 2), 'utf8')

const electronExe = packagedExe || path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron')
if (!packagedExe && !existsSync(electronExe)) {
  const installer = path.join(root, 'node_modules', 'electron', 'install.js')
  if (existsSync(installer)) {
    console.log('未找到 Electron 运行时，先执行 node_modules/electron/install.js 下载…')
    await runNode([installer], process.env)
  }
}
if (!existsSync(electronExe)) {
  console.error(`找不到 Electron：${electronExe}（请先执行 npm ci && npm run rebuild）`)
  process.exit(1)
}
const env = { ...process.env, KELDE_BOOTSTRAP_DIR: profileDir, KELDE_CAPTURE_PLAN: planPath, KELDE_SMOKE_EXPORT_DIR: exportsDir }
delete env.ELECTRON_RUN_AS_NODE
const useSmokeApp = !packagedExe && (shouldBuild || existsSync(path.join(smokeAppDir, 'package.json')))
const args = packagedExe ? [] : useSmokeApp ? [smokeAppDir] : ['.']
const child = spawn(electronExe, args, { cwd: packagedExe ? path.dirname(packagedExe) : root, env, stdio: 'ignore' })
const timer = setTimeout(() => {
  console.error(`冒烟超时（150s）：${runDir}`)
  child.kill()
  process.exit(1)
}, 150000)

async function verifyExports() {
  const files = existsSync(exportsDir) ? readdirSync(exportsDir).filter((file) => file.endsWith('.xlsx')) : []
  const problems = []
  for (const check of exportChecks) {
    const hit = files.find((file) => file.startsWith(check.prefix))
    if (!hit) {
      problems.push(`缺少 ${check.prefix}*.xlsx`)
      continue
    }
    const file = path.join(exportsDir, hit)
    try {
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.readFile(file)
      const names = workbook.worksheets.map((sheet) => sheet.name)
      const missing = check.sheets.filter((sheet) => !names.includes(sheet))
      if (missing.length > 0) problems.push(`${hit} 缺 sheet：${missing.join(',')}`)
      if (statSync(file).size < 2000) problems.push(`${hit} 体积过小`)
    } catch (error) {
      problems.push(`${hit} 回读失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return problems
}

child.on('exit', async (code) => {
  clearTimeout(timer)
  const shots = existsSync(shotsDir) ? readdirSync(shotsDir).filter((file) => file.endsWith('.png')) : []
  const missing = steps.filter((step) => !shots.includes(`${step.name}.png`))
  const empty = shots.filter((file) => statSync(path.join(shotsDir, file)).size < 5000)
  const exportProblems = await verifyExports()
  if (code !== 0 || missing.length > 0 || empty.length > 0 || exportProblems.length > 0) {
    console.error(
      `冒烟失败：退出码 ${code}，缺少 ${missing.map((s) => s.name).join(',') || '无'}，空图 ${empty.join(',') || '无'}，导出问题 ${exportProblems.join('；') || '无'}，目录 ${runDir}`
    )
    process.exit(1)
  }
  console.log(`Electron 冒烟通过：${shots.length} 张多分辨率截图 + 3 条台账导出回读正常，目录 ${runDir}`)
  rmSync(runDir, { recursive: true, force: true })
})