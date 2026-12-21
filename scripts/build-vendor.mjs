/**
 * 把 exceljs 单独打成一个自包含的 CJS 文件：out/vendor/exceljs.cjs
 * 冒烟构建（KELDE_SMOKE=1）落到 out-smoke/vendor/exceljs.cjs，和正式构建 out/ 物理隔离。
 *
 * 为什么要这一步：
 * exceljs 有一串很深的纯 JS 传递依赖（get-intrinsic → call-bind-apply-helpers ……）。
 * electron-builder 收集 app.asar 的 node_modules 时会漏掉其中个别包，
 * 打出来的客户端一执行「全部导出」就报 Cannot find module，导出全部失败。
 * 用 esbuild 把 exceljs 连同依赖打成单文件放进 out/，asar 里就只认这一个文件，
 * 客户机上不会再因为依赖收集问题挂掉。
 *
 * 注意：electron-vite build 会清空对应输出目录，所以这个脚本必须在它之后跑。
 */
import { build } from 'esbuild'
import { mkdir } from 'node:fs/promises'
import { statSync } from 'node:fs'

const outRoot = process.env.KELDE_SMOKE === '1' ? 'out-smoke' : 'out'
const vendorDir = `${outRoot}/vendor`
const vendorPath = `${vendorDir}/exceljs.cjs`

await mkdir(vendorDir, { recursive: true })

await build({
  entryPoints: ['node_modules/exceljs/lib/exceljs.nodejs.js'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  // 让 electron 自己的模块留空引用，exceljs 本身不依赖它们
  external: ['electron'],
  outfile: vendorPath,
  logLevel: 'info'
})

console.log(`[build-vendor] ${vendorPath} 已生成`)

try {
  const { size } = statSync(vendorPath)
  if (size < 500 * 1024) {
    throw new Error(`[build-vendor] ${vendorPath} 只有 ${size} 字节，明显不完整`)
  }
} catch (error) {
  console.error('[build-vendor] 没生成出可用的 exceljs 单文件，打包会缺 Excel 功能，已中止')
  throw error
}
