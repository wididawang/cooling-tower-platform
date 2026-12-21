import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { CalendarEntry } from '@shared/types'
import { addDays, dayKey, startOfDay } from './labels'
import { PageTemplate } from '@renderer/components/ui'

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']
const WEEKDAY_FULL = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

const KIND_LABEL: Record<CalendarEntry['kind'], string> = {
  task: '任务',
  purchase: '采购',
  milestone: '里程碑',
  quality: '质检',
  aftersales: '售后回访'
}

function entryTone(entry: CalendarEntry): { box: string; dot: string } {
  if (entry.kind === 'purchase') {
    return { box: 'border-[rgba(139,124,255,0.34)] bg-[rgba(139,124,255,0.12)] text-[#c9c1ff]', dot: 'bg-[#8B7CFF]' }
  }
  if (entry.kind === 'milestone') {
    return {
      box: entry.status === 'done' ? 'border-line/60 bg-[#0b1b2a] text-slate-400' : 'border-[rgba(75,139,255,0.36)] bg-[rgba(75,139,255,0.13)] text-[#a9c8ff]',
      dot: entry.status === 'done' ? 'bg-[#6f8ca6]' : 'bg-[#4B8BFF]'
    }
  }
  if (entry.kind === 'quality') {
    return {
      box: entry.status === 'closed' ? 'border-line/60 bg-[#0b1b2a] text-slate-400' : 'border-[rgba(53,208,223,0.3)] bg-[rgba(53,208,223,0.1)] text-[#8be7f1]',
      dot: entry.status === 'closed' ? 'bg-[#6f8ca6]' : 'bg-[#35D0DF]'
    }
  }
  if (entry.kind === 'aftersales') {
    return { box: 'border-[rgba(242,184,75,0.38)] bg-[rgba(242,184,75,0.12)] text-[#f8d48c]', dot: 'bg-[#F2B84B]' }
  }
  if (entry.status === 'done' || entry.status === 'cancelled') {
    return { box: 'border-line/60 bg-[#0b1b2a] text-slate-400', dot: 'bg-[#6f8ca6]' }
  }
  if (entry.priority === 'urgent') {
    return { box: 'border-[rgba(240,107,120,0.4)] bg-[rgba(240,107,120,0.13)] text-[#ffb4bc]', dot: 'bg-[#F06B78]' }
  }
  if (entry.priority === 'high') {
    return { box: 'border-[rgba(242,184,75,0.38)] bg-[rgba(242,184,75,0.12)] text-[#f8d48c]', dot: 'bg-[#F2B84B]' }
  }
  return { box: 'border-[rgba(53,208,223,0.3)] bg-[rgba(53,208,223,0.1)] text-[#8be7f1]', dot: 'bg-[#35D0DF]' }
}

function formatSelected(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  if (!y || !m || !d) return key
  const date = new Date(y, m - 1, d)
  return `${m} 月 ${d} 日 · ${WEEKDAY_FULL[date.getDay()]}`
}

export default function CalendarPage(): JSX.Element {
  const navigate = useNavigate()
  const today = useMemo(() => new Date(), [])
  const todayKey = dayKey(today)
  const [cursor, setCursor] = useState<Date>(() => new Date(today.getFullYear(), today.getMonth(), 1))
  const [selectedKey, setSelectedKey] = useState<string>(todayKey)
  const [entries, setEntries] = useState<CalendarEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const gridStart = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1)
    const offset = (first.getDay() + 6) % 7
    return addDays(first, -offset)
  }, [cursor])
  const days = useMemo(() => Array.from({ length: 42 }, (_, index) => addDays(gridStart, index)), [gridStart])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const from = startOfDay(gridStart)
    const to = addDays(from, 42)
    window.api.workcenter
      .calendar(from.toISOString(), to.toISOString())
      .then((response) => {
        if (cancelled) return
        if (response.ok) {
          setEntries(response.data)
          setError(null)
        } else {
          setError(response.error)
        }
        setLoading(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : '读取日历数据失败')
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [gridStart, refreshTick])

  const byDate = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>()
    for (const entry of entries) {
      const list = map.get(entry.date) ?? []
      list.push(entry)
      map.set(entry.date, list)
    }
    return map
  }, [entries])

  const monthPrefix = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`
  const monthEntries = useMemo(() => entries.filter((entry) => entry.date.startsWith(monthPrefix)), [entries, monthPrefix])
  const monthTaskCount = monthEntries.filter((entry) => entry.kind === 'task').length
  const monthPurchaseCount = monthEntries.filter((entry) => entry.kind === 'purchase').length
  const monthOtherCount = monthEntries.filter((entry) => !['task', 'purchase'].includes(entry.kind)).length
  const selectedEntries = byDate.get(selectedKey) ?? []

  const goMonth = (delta: number): void => {
    const next = new Date(cursor.getFullYear(), cursor.getMonth() + delta, 1)
    setCursor(next)
    if (next.getFullYear() === today.getFullYear() && next.getMonth() === today.getMonth()) setSelectedKey(todayKey)
    else setSelectedKey(dayKey(next))
  }

  const goToday = (): void => {
    setCursor(new Date(today.getFullYear(), today.getMonth(), 1))
    setSelectedKey(todayKey)
  }

  return (
    <PageTemplate
      variant="list"
      eyebrow="CALENDAR & TIMELINE"
      title="日历时间线"
      description="按日期汇总任务截止时间、采购单下单 / 交货节点、项目里程碑、质检计划与售后回访 · 只展示数据库里真实存在的日期"
      actions={
        <>
          <button type="button" className="btn h-8" onClick={() => setRefreshTick((value) => value + 1)} disabled={loading}>
            {loading ? '刷新中…' : '刷新'}
          </button>
          <button type="button" className="btn-primary h-8" onClick={() => navigate('/tasks?new=1')}>
            + 新建任务
          </button>
        </>
      }
    >

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="tech-panel overflow-hidden">
          {/* 月份切换 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 px-4 py-3">
            <div className="flex items-center gap-2">
              <button type="button" className="btn h-7 w-7 px-0" aria-label="上个月" onClick={() => goMonth(-1)}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M15 5l-7 7 7 7" />
                </svg>
              </button>
              <button type="button" className="btn h-7 px-2.5 text-[12px]" onClick={goToday}>
                今天
              </button>
              <button type="button" className="btn h-7 w-7 px-0" aria-label="下个月" onClick={() => goMonth(1)}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M9 5l7 7-7 7" />
                </svg>
              </button>
              <div className="ml-2 text-[15px] font-semibold tracking-[-0.1px] text-slate-900">
                {cursor.getFullYear()} 年 {cursor.getMonth() + 1} 月
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[#35D0DF]" /> 任务截止 {monthTaskCount}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[#8B7CFF]" /> 采购节点 {monthPurchaseCount}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[#4B8BFF]" /> 里程碑 / 质检 / 回访 {monthOtherCount}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-[#F06B78]" /> 紧急 / 逾期
              </span>
            </div>
          </div>

          {error ? (
            <div className="border-b border-[#f06b78]/30 bg-[#f06b78]/10 px-4 py-2 text-[12px] text-[#ffb4bc]">
              读取日历数据失败：{error}
            </div>
          ) : null}

          <div className="grid grid-cols-7 border-b border-line/70 bg-[#0b1b2a]/70">
            {WEEKDAYS.map((label) => (
              <div key={label} className="px-2 py-2 text-center text-[11px] font-medium tracking-wider text-slate-400">
                周{label}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-px bg-[rgba(41,68,90,0.55)]">
            {days.map((day) => {
              const key = dayKey(day)
              const inMonth = day.getMonth() === cursor.getMonth()
              const isToday = key === todayKey
              const isSelected = key === selectedKey
              const dayEntries = byDate.get(key) ?? []
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedKey(key)}
                  aria-label={`${key}，${dayEntries.length} 条记录`}
                  aria-pressed={isSelected}
                  className={`relative flex min-h-[86px] flex-col p-1.5 text-left transition-colors ${
                    inMonth ? 'bg-[#0c2033] hover:bg-[#112a40]' : 'bg-[#091826] hover:bg-[#0d2032]'
                  } ${isSelected ? 'z-[1] shadow-[inset_0_0_0_1px_rgba(53,208,223,0.75)]' : ''}`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`num flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11.5px] ${
                        isToday
                          ? 'bg-gradient-to-br from-[#4B8BFF] to-[#35D0DF] font-semibold text-[#04141f]'
                          : inMonth
                            ? 'text-slate-700'
                            : 'text-slate-400'
                      }`}
                    >
                      {day.getDate()}
                    </span>
                    {dayEntries.length > 2 ? <span className="num text-[10px] text-slate-400">+{dayEntries.length - 2}</span> : null}
                  </div>
                  <div className="mt-1 min-h-0 flex-1 space-y-1 overflow-hidden">
                    {dayEntries.slice(0, 2).map((entry) => {
                      const tone = entryTone(entry)
                      return (
                        <div
                          key={entry.id}
                          title={`${KIND_LABEL[entry.kind]}：${entry.title}${entry.subtitle ? ` · ${entry.subtitle}` : ''}`}
                          className={`flex items-center gap-1 truncate rounded-[4px] border px-1.5 py-[2px] text-[10.5px] leading-[15px] ${tone.box}`}
                        >
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot}`} />
                          <span className="truncate">{entry.title}</span>
                        </div>
                      )
                    })}
                  </div>
                </button>
              )
            })}
          </div>
          <div className="flex items-center justify-between border-t border-line/70 px-4 py-1.5 text-[11px] text-slate-400">
            <span>{loading ? '正在读取本月数据…' : '点击日期查看当天全部事项'}</span>
            <span>周一开始 · 6 周视图</span>
          </div>
        </div>

        {/* 选中日期详情 */}
        <aside className="tech-panel flex flex-col self-start">
          <div className="border-b border-line/80 px-4 py-3">
            <div className="text-[13px] font-semibold text-slate-900">{formatSelected(selectedKey)}</div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {selectedKey === todayKey ? '今天 · ' : ''}
              {selectedEntries.length > 0 ? `共 ${selectedEntries.length} 条事项` : '当天暂无事项'}
            </div>
          </div>
          <div className="space-y-2 p-3">
            {selectedEntries.length === 0 ? (
              <div className="rounded-ctl border border-dashed border-line px-3 py-6 text-center text-[12px] leading-5 text-slate-400">
                这一天没有任务截止、采购、里程碑、质检或售后回访节点。
                <div className="mt-1 text-[11px]">可在这天安排一条任务，或从快速收件箱整理。</div>
              </div>
            ) : (
              selectedEntries.map((entry) => {
                const tone = entryTone(entry)
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => navigate(entry.route)}
                    className="block w-full rounded-ctl border border-line/70 bg-[#0b1b2a] p-2.5 text-left transition-colors hover:border-brand/50 hover:bg-[#0f2438]"
                  >
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${tone.dot}`} />
                      <span className="chip chip-muted">{KIND_LABEL[entry.kind]}</span>
                      {entry.priority ? <span className="text-[10.5px] text-slate-400">优先级 {entry.priority === 'urgent' ? '紧急' : entry.priority === 'high' ? '高' : entry.priority === 'medium' ? '普通' : '低'}</span> : null}
                    </div>
                    <div className="mt-1.5 text-[12.5px] font-medium text-slate-800">{entry.title}</div>
                    {entry.subtitle ? <div className="mt-1 line-clamp-2 text-[11px] leading-[17px] text-slate-500">{entry.subtitle}</div> : null}
                    <div className="mt-1.5 text-[11px] text-brand">打开 →</div>
                  </button>
                )
              })
            )}
            <button type="button" className="btn w-full" onClick={() => navigate('/tasks?new=1')}>
              + 新建一条任务
            </button>
          </div>
        </aside>
      </div>
    </PageTemplate>
  )
}