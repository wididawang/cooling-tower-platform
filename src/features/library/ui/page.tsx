import { useSearchParams } from 'react-router-dom'
import { BookOpen, Search } from 'lucide-react'
import DocsTab from '@features/library/ui/DocsTab'
import IndexTab from '@features/library/ui/IndexTab'
import ReferenceLibraryBoard from '@features/library/ui/ReferenceLibraryBoard'
import { PageTemplate, Tabs } from '@renderer/components/ui'

const LIBRARY_TABS = [
  { value: 'docs' as const, label: '技术档案', icon: BookOpen },
  { value: 'index' as const, label: '资料索引', icon: Search }
]

/**
 * 技术资料管理：
 * - 技术档案（documents）：登记型资料档案，支持分类、版本、有效状态、索引检查、打开/定位、修改记录；
 * - 资料索引（原 library）：对来源目录做只读扫描与全文摘要检索。
 * 两个能力共用同一页面，通过 URL ?tab=docs|index 切换，互不覆盖各自的数据表。
 */
export default function LibraryPage(): JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams()
  const tab: 'docs' | 'index' = searchParams.get('tab') === 'index' ? 'index' : 'docs'
  const docParam = Number(searchParams.get('doc'))
  const initialDocId = Number.isInteger(docParam) && docParam > 0 ? docParam : null
  const initialKeyword = searchParams.get('q') ?? undefined

  const switchTab = (next: 'docs' | 'index'): void => {
    if (next === tab) return
    const params = new URLSearchParams(searchParams)
    params.delete('doc')
    params.delete('q')
    if (next === 'index') params.set('tab', 'index')
    else params.delete('tab')
    setSearchParams(params, { replace: true })
  }

  return (
    <PageTemplate
      variant="list"
      fill
      eyebrow="TECHNICAL DOCUMENTS"
      title="技术资料管理"
      description="技术档案归档与只读资料索引 · 平台只登记文件位置，绝不搬动、改名或删除原文件（除手动「移入回收站」）"
      actions={<Tabs items={LIBRARY_TABS} value={tab} onChange={switchTab} ariaLabel="技术资料管理视图" />}
    >
      <ReferenceLibraryBoard />
      {tab === 'docs' ? (
        <DocsTab key={`docs-${initialDocId ?? 'none'}`} initialDocId={initialDocId} initialKeyword={initialKeyword} />
      ) : (
        <IndexTab initialKeyword={initialKeyword} />
      )}
    </PageTemplate>
  )
}