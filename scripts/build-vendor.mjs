/**
 * 把 exceljs 单独打成一个自包含的 CJS 文件：out/vendor/exceljs.cjs
 *
 * 为什么要这一步：
 * exceljs 有一串很深的纯 JS 传递依赖（get-intrinsic → call-bind-apply-helpers ……）。
 * electron-builder 收集 app.asar 的 node_modules 时会漏掉其中个别包，
 * 打出来的客户端一执行「全部导出」就报 Cannot find module，导出全部失败。
 * 用 esbuild 把 exceljs 连同依赖打成单文件放进 out/，asar 里就只认这一个文件，
 * 客户机上不会再因为依赖收集问题挂掉。
 *
 * 注意：electron-vite build 会清空 out/，所以这个脚本必须在它之后跑。
 */
import { build } from 'esbuild'
import { mkdir } from 'node:fs/promises'

await mkdir('out/vendor', { recursive: true })

await build({
  entryPoints: ['node_modules/exceljs/lib/exceljs.nodejs.js'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  // 让 electron 自己的模块留空引用，exceljs 本身不依赖它们
  external: ['electron'],
  outfile: 'out/vendor/exceljs.cjs',
  logLevel: 'info'
})

console.log('[build-vendor] out/vendor/exceljs.cjs 已生成')
