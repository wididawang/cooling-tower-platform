import { useNavigate } from 'react-router-dom'

/**
 * 资料库统一入口的页内切换：文件资料（/library）与型号资料（/engineering）
 * 是同一个「资料库」的两个面，导航只留一个入口，页内切换，不合并数据。
 */
export function LibraryTabs({ active }: { active: 'files' | 'models' }): JSX.Element {
  const navigate = useNavigate()
  const tabClass = (isActive: boolean): string =>
    `rounded-lg px-3 py-1.5 text-[12.5px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
      isActive ? 'bg-brand-soft font-medium text-brand' : 'text-secondary hover:bg-surface2 hover:text-primary'
    }`
  return (
    <div className="flex items-center gap-1" role="tablist" aria-label="资料库切换">
      <button type="button" role="tab" aria-selected={active === 'files'} className={tabClass(active === 'files')} onClick={() => navigate('/library')}>
        文件资料
      </button>
      <button type="button" role="tab" aria-selected={active === 'models'} className={tabClass(active === 'models')} onClick={() => navigate('/engineering')}>
        型号资料（只读）
      </button>
    </div>
  )
}
