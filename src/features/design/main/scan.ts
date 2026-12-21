import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { DesignNode, DesignProjectScan } from '@features/design/types'
import { AppError } from '@main/utils/result'

/** 默认打开 100T 项目，用户也可以另选目录 */
export const DEFAULT_PROJECT_DIR = 'G:\\LC\\单排管闭式横流冷却塔\\100T\\100T横流塔三维图\\100T横流塔三维图'

function describe(file: string, level: 1 | 2): DesignNode | null {
  try {
    const st = statSync(file)
    if (!st.isFile()) return null
    return {
      name: file.split(/[\\/]/).pop() ?? file,
      kind: file.toLowerCase().endsWith('.iam') ? 'assembly' : 'part',
      sizeBytes: st.size,
      modifiedAt: st.mtime.toISOString(),
      level
    }
  } catch {
    return null
  }
}

function listDir(dir: string, level: 1 | 2, out: DesignNode[]): void {
  let entries: string[] = []
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const name of entries) {
    if (!/\.(iam|ipt)$/i.test(name)) continue
    const node = describe(join(dir, name), level)
    if (node) out.push(node)
  }
}

export function scanProject(dir?: string): DesignProjectScan {
  const root = (dir?.trim() || DEFAULT_PROJECT_DIR).replace(/[\\/]+$/, '')
  try {
    if (!statSync(root).isDirectory()) throw new Error('not a dir')
  } catch {
    throw new AppError('这个文件夹打不开，检查路径是否还在')
  }

  const nodes: DesignNode[] = []
  listDir(root, 1, nodes)
  let subDirs: string[] = []
  try {
    subDirs = readdirSync(root).filter((name) => {
      try {
        return statSync(join(root, name)).isDirectory()
      } catch {
        return false
      }
    })
  } catch {
    subDirs = []
  }
  for (const sub of subDirs) listDir(join(root, sub), 2, nodes)

  nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'assembly' ? -1 : 1))

  return {
    dir: root,
    assemblies: nodes.filter((node) => node.kind === 'assembly').length,
    parts: nodes.filter((node) => node.kind === 'part').length,
    nodes,
    scannedAt: new Date().toISOString()
  }
}
