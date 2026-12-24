import type { LibraryFolderSummary } from '../types'

export interface FolderTreeNode extends LibraryFolderSummary {
  children: FolderTreeNode[]
}

/** 把扁平文件夹列表建成树：父节点不存在的孤儿节点按顶层展示，同级按名称排序 */
export function buildFolderTree(folders: LibraryFolderSummary[]): FolderTreeNode[] {
  const activeIds = new Set(folders.map((folder) => folder.id))
  const nodes = new Map<string, FolderTreeNode>()
  for (const folder of folders) nodes.set(folder.id, { ...folder, children: [] })
  const roots: FolderTreeNode[] = []
  for (const folder of folders) {
    const node = nodes.get(folder.id)
    if (!node) continue
    const parentId = folder.parentId && activeIds.has(folder.parentId) ? folder.parentId : null
    if (parentId) nodes.get(parentId)?.children.push(node)
    else roots.push(node)
  }
  const sortNodes = (list: FolderTreeNode[]): void => {
    list.sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN'))
    for (const item of list) sortNodes(item.children)
  }
  sortNodes(roots)
  return roots
}

/** 从根到指定文件夹的完整路径；找不到返回空数组 */
export function getFolderPath(folders: LibraryFolderSummary[], folderId: string | null | undefined): LibraryFolderSummary[] {
  if (!folderId) return []
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const path: LibraryFolderSummary[] = []
  const seen = new Set<string>()
  let current = byId.get(folderId)
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    path.unshift(current)
    current = current.parentId ? byId.get(current.parentId) : undefined
  }
  return path
}

/** 文件所在目录展示文本：项目资料 / 图纸 */
export function folderPathLabel(folders: LibraryFolderSummary[], folderId: string): string {
  const path = getFolderPath(folders, folderId)
  return path.length > 0 ? path.map((folder) => folder.name).join(' / ') : '—'
}

/** 某文件夹及其全部后代文件夹 ID（用于移动时排除自身与子树） */
export function getDescendantFolderIds(folders: LibraryFolderSummary[], folderId: string): Set<string> {
  const childrenByParent = new Map<string, LibraryFolderSummary[]>()
  for (const folder of folders) {
    if (!folder.parentId) continue
    const list = childrenByParent.get(folder.parentId) ?? []
    list.push(folder)
    childrenByParent.set(folder.parentId, list)
  }
  const result = new Set<string>()
  const stack = [folderId]
  while (stack.length > 0) {
    const id = stack.pop() as string
    if (result.has(id)) continue
    result.add(id)
    for (const child of childrenByParent.get(id) ?? []) stack.push(child.id)
  }
  return result
}

export function fileTypeLabel(extension: string | null): string {
  return extension ? extension.toUpperCase() : '—'
}