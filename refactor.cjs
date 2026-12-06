/**
 * 一次性重构脚本：把 src 按左侧导航功能拆到 src/features/<功能>/{ui,main}，
 * 顺便把所有相对引用改成 @main/@features/@shared/@renderer 别名，避免层级漂移。
 * 跑完即可删除本脚本。
 */
const fs = require('fs')
const path = require('path')

const root = __dirname
const src = path.join(root, 'src')

const moves = {
  // 采购清单
  'src/main/repo/purchaseRepo.ts': 'src/features/purchase/main/purchaseRepo.ts',
  'src/main/services/purchaseService.ts': 'src/features/purchase/main/purchaseService.ts',
  'src/main/services/purchaseExport.ts': 'src/features/purchase/main/purchaseExport.ts',
  'src/main/services/purchaseAnalyze.ts': 'src/features/purchase/main/purchaseAnalyze.ts',
  'src/main/ipc/purchaseIpc.ts': 'src/features/purchase/main/ipc.ts',
  'src/renderer/src/pages/Purchase.tsx': 'src/features/purchase/ui/page.tsx',
  'src/renderer/src/store/purchaseStore.ts': 'src/features/purchase/ui/store.ts',

  // 项目台账（含合同附件、图纸）
  'src/main/repo/projectRepo.ts': 'src/features/project/main/projectRepo.ts',
  'src/main/repo/attachmentRepo.ts': 'src/features/project/main/attachmentRepo.ts',
  'src/main/repo/drawingRepo.ts': 'src/features/project/main/drawingRepo.ts',
  'src/main/services/projectService.ts': 'src/features/project/main/projectService.ts',
  'src/main/services/attachmentService.ts': 'src/features/project/main/attachmentService.ts',
  'src/main/services/drawingService.ts': 'src/features/project/main/drawingService.ts',
  'src/main/ipc/projectIpc.ts': 'src/features/project/main/projectIpc.ts',
  'src/main/ipc/attachmentIpc.ts': 'src/features/project/main/attachmentIpc.ts',
  'src/main/ipc/drawingIpc.ts': 'src/features/project/main/drawingIpc.ts',
  'src/renderer/src/pages/Projects.tsx': 'src/features/project/ui/Projects.tsx',
  'src/renderer/src/pages/ProjectDetail.tsx': 'src/features/project/ui/ProjectDetail.tsx',
  'src/renderer/src/components/AttachmentList.tsx': 'src/features/project/ui/AttachmentList.tsx',
  'src/renderer/src/store/projectStore.ts': 'src/features/project/ui/store.ts',
  'src/renderer/src/store/attachmentStore.ts': 'src/features/project/ui/attachmentStore.ts',

  // 资料库
  'src/main/repo/libraryRepo.ts': 'src/features/library/main/libraryRepo.ts',
  'src/main/services/libraryService.ts': 'src/features/library/main/libraryService.ts',
  'src/main/ipc/libraryIpc.ts': 'src/features/library/main/ipc.ts',
  'src/renderer/src/pages/Library.tsx': 'src/features/library/ui/page.tsx',
  'src/renderer/src/store/libraryStore.ts': 'src/features/library/ui/store.ts',

  // 冷却塔项目文件
  'src/main/repo/workspaceRepo.ts': 'src/features/workspace/main/workspaceRepo.ts',
  'src/main/services/workspaceService.ts': 'src/features/workspace/main/workspaceService.ts',
  'src/main/ipc/workspaceIpc.ts': 'src/features/workspace/main/ipc.ts',
  'src/renderer/src/pages/Workspace.tsx': 'src/features/workspace/ui/page.tsx',
  'src/renderer/src/store/workspaceStore.ts': 'src/features/workspace/ui/store.ts',

  // 设置（含备份、应用信息）
  'src/main/repo/settingsRepo.ts': 'src/features/settings/main/settingsRepo.ts',
  'src/main/services/settingsService.ts': 'src/features/settings/main/settingsService.ts',
  'src/main/services/backupService.ts': 'src/features/settings/main/backupService.ts',
  'src/main/ipc/appIpc.ts': 'src/features/settings/main/appIpc.ts',
  'src/main/ipc/settingsIpc.ts': 'src/features/settings/main/settingsIpc.ts',
  'src/renderer/src/pages/Settings.tsx': 'src/features/settings/ui/page.tsx',

  // 仪表盘
  'src/renderer/src/pages/Dashboard.tsx': 'src/features/dashboard/ui/page.tsx',

  // 通用工具挪到 main/utils
  'src/main/services/dirService.ts': 'src/main/utils/dir.ts'
}

const walk = (dir, out) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx|css)$/.test(entry.name)) out.push(full)
  }
  return out
}

const files = walk(src, [])
const store = new Map(files.map((file) => [file, fs.readFileSync(file, 'utf8')]))

const aliasOf = (abs) => {
  let rel = path.relative(src, abs).split(path.sep).join('/')
  rel = rel.replace(/\/index\.(ts|tsx)$/, '').replace(/\.(ts|tsx)$/, '')
  if (rel.startsWith('main/')) return '@main/' + rel.slice(5)
  if (rel.startsWith('preload/')) return '@preload/' + rel.slice(8)
  if (rel.startsWith('features/')) return '@features/' + rel.slice(9)
  if (rel.startsWith('shared/')) return '@shared/' + rel.slice(7)
  if (rel.startsWith('renderer/src/')) return '@renderer/' + rel.slice(13)
  return null
}

const resolveSpec = (fromFile, spec) => {
  const base = path.resolve(path.dirname(fromFile), spec)
  const tries = [base, base + '.ts', base + '.tsx', base + '.css', path.join(base, 'index.ts'), path.join(base, 'index.tsx')]
  for (const candidate of tries) {
    if (store.has(candidate)) return candidate
  }
  return null
}

const moveTarget = (abs) => {
  const rel = path.relative(root, abs).split(path.sep).join('/')
  return moves[rel] ? path.join(root, moves[rel]) : abs
}

const report = []
for (const [file, original] of store) {
  if (!/\.(ts|tsx)$/.test(file)) continue
  const rel = path.relative(root, file).split(path.sep).join('/')
  const targetRel = moves[rel]
  const newFile = targetRel ? path.join(root, targetRel) : file

  let code = original.replace(/(\bfrom\s*|\bimport\s*)(['"])(\.[^'"]*)\2/g, (whole, lead, quote, spec) => {
    const resolved = resolveSpec(file, spec)
    if (!resolved) return whole
    const alias = aliasOf(moveTarget(resolved))
    if (!alias) return whole
    return lead + quote + alias + quote
  })

  if (targetRel) {
    fs.mkdirSync(path.dirname(newFile), { recursive: true })
    fs.writeFileSync(newFile, code)
    fs.unlinkSync(file)
    report.push(`move ${rel} -> ${targetRel}`)
  } else {
    fs.writeFileSync(file, code)
  }
}

fs.writeFileSync(path.join(root, 'refactor-report.txt'), report.join('\n'))
console.log(report.length + ' files moved')
