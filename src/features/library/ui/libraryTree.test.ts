import { describe, expect, it } from 'vitest'
import type { LibraryFolderSummary } from '../types'
import { buildFolderTree, fileTypeLabel, folderPathLabel, getDescendantFolderIds, getFolderPath } from './libraryTree'

function folder(id: string, name: string, parentId: string | null = null): LibraryFolderSummary {
  return {
    id,
    parentId,
    name,
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    deletedAt: null,
    directFileCount: 0,
    totalFileCount: 0
  }
}

const folders: LibraryFolderSummary[] = [
  folder('root', '项目资料'),
  folder('cad', 'CAD 图纸', 'root'),
  folder('cad-a', '一期', 'cad'),
  folder('quotes', '报价文件', 'root'),
  folder('other', '其他资料')
]

describe('资料库目录树工具', () => {
  it('建树按父子关系嵌套并按名称排序，面包屑路径完整', () => {
    const roots = buildFolderTree(folders)
    expect(roots.map((node) => node.name)).toEqual(['其他资料', '项目资料'])
    const project = roots.find((node) => node.id === 'root')
    expect(project?.children.map((node) => node.id).sort()).toEqual(['cad', 'quotes'])
    const cadNode = project?.children.find((node) => node.id === 'cad')
    expect(cadNode?.children.map((node) => node.name)).toEqual(['一期'])

    expect(getFolderPath(folders, 'cad-a').map((item) => item.name)).toEqual(['项目资料', 'CAD 图纸', '一期'])
    expect(folderPathLabel(folders, 'cad-a')).toBe('项目资料 / CAD 图纸 / 一期')
    expect(getFolderPath(folders, null)).toEqual([])
    expect(folderPathLabel(folders, 'missing')).toBe('—')
  })

  it('移动时排除自身和全部后代，避免把文件夹移进自己的子目录', () => {
    expect([...getDescendantFolderIds(folders, 'root')].sort()).toEqual(['cad', 'cad-a', 'quotes', 'root'])
    expect([...getDescendantFolderIds(folders, 'cad')].sort()).toEqual(['cad', 'cad-a'])
    expect([...getDescendantFolderIds(folders, 'quotes')]).toEqual(['quotes'])
  })

  it('文件类型显示统一转大写，无扩展名显示占位符', () => {
    expect(fileTypeLabel('pdf')).toBe('PDF')
    expect(fileTypeLabel('docx')).toBe('DOCX')
    expect(fileTypeLabel(null)).toBe('—')
  })
})