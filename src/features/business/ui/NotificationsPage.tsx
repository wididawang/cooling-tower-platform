import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, BellOff, Check, Clock, ExternalLink, RefreshCw, Settings2 } from 'lucide-react'
import { Badge, Button, Card, EmptyState, IconButton, PageTemplate, Skeleton, Tabs } from '@renderer/components/ui'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { formatDateTime } from '@renderer/utils/format'
import type { NotificationItem, NotificationRules, NotificationSyncLogRecord } from '@shared/types'
import { unwrap } from './useApiData'

type Filter = 'unread' | 'all' | 'muted' | 'invalid'

const KIND_LABEL: Record<string, string> = {
  task: '任务',
  purchase: '采购',
  inventory: '库存',
  quality: '质量',
  service: '售后',
  milestone: '里程碑',
  system: '系统'
}

export default function NotificationsPage(): JSX.Element {
  const navigate = useNavigate()
  const [filter, setFilter] = useState<Filter>('unread')
  const [items, setItems] = useState<NotificationItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const [rules, setRules] = useState<NotificationRules | null>(null)
  const [showRules, setShowRules] = useState(false)
  const [savingRules, setSavingRules] = useState(false)
  const [syncLogs, setSyncLogs] = useState<NotificationSyncLogRecord[]>([])

  const load = useCallback(
    async (sync = false): Promise<void> => {
      setLoading(true)
      try {
        if (sync) await unwrap(window.api.business.notifications.sync())
        const list = await unwrap(window.api.business.notifications.list({ status: filter }))
        setItems(list)
        setError(null)
      } catch (err) {
        setError(err instanceof Error ? err.message : '读取通知失败')
      } finally {
        setLoading(false)
      }
    },
    [filter]
  )

  useEffect(() => {
    void load(false)
  }, [load])

  useEffect(() => {
    window.api.business.notifications
      .rules()
      .then((response) => {
        if (response.ok) setRules(response.data)
      })
      .catch(() => undefined)
    window.api.business.notifications
      .syncLogs()
      .then((response) => {
        if (response.ok) setSyncLogs(response.data)
      })
      .catch(() => undefined)
  }, [])

  const syncNow = async (): Promise<void> => {
    setBusy('sync')
    try {
      const result = await unwrap(window.api.business.notifications.sync())
      toastSuccess(result.created > 0 ? `已同步，新增 ${result.created} 条提醒` : '已同步，没有新的提醒')
      window.dispatchEvent(new Event('kelde:notifications-changed'))
      await load(false)
      const logs = await window.api.business.notifications.syncLogs()
      if (logs.ok) setSyncLogs(logs.data)
    } catch (err) {
      toastError(err instanceof Error ? err.message : '同步失败')
    } finally {
      setBusy('')
    }
  }

  const runAction = async (key: string, action: () => Promise<unknown>): Promise<void> => {
    setBusy(key)
    try {
      await action()
      window.dispatchEvent(new Event('kelde:notifications-changed'))
      await load(false)
    } catch (err) {
      toastError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusy('')
    }
  }

  const saveRules = async (patch: Partial<NotificationRules>): Promise<void> => {
    if (!rules) return
    const next = { ...rules, ...patch }
    setRules(next)
    setSavingRules(true)
    try {
      const saved = await unwrap(window.api.business.notifications.saveRules(next))
      setRules(saved)
      toastSuccess('提醒规则已保存')
    } catch (err) {
      toastError(err instanceof Error ? err.message : '保存规则失败')
      const fresh = await window.api.business.notifications.rules()
      if (fresh.ok) setRules(fresh.data)
    } finally {
      setSavingRules(false)
    }
  }

  const ruleToggles: { key: keyof NotificationRules; label: string }[] = [
    { key: 'taskOverdue', label: '任务逾期' },
    { key: 'purchaseDue', label: '采购到期 / 交付到期' },
    { key: 'lowStock', label: '库存低于安全量' },
    { key: 'quality', label: '质检异常 / 待办' },
    { key: 'approvalTodo', label: '审批待办' },
    { key: 'service', label: '售后回访到期' },
    { key: 'milestone', label: '项目里程碑临近 / 受阻' },
    { key: 'dailyDigest', label: '每日汇总一次' },
    { key: 'weekendMute', label: '周末不推送' }
  ]

  return (
<PageTemplate
      variant="list"
        eyebrow="NOTIFICATIONS"
        title="通知中心"
        description="提醒规则来自真实业务数据（逾期任务、采购到期、低库存、质量异常、售后回访、里程碑），可重复同步并自动去重；源记录删除后通知标记失效，不再跳转死链接。"
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" icon={<Settings2 size={14} />} onClick={() => setShowRules((value) => !value)}>
              {showRules ? '收起规则' : '提醒规则'}
            </Button>
            <Button variant="primary" icon={<RefreshCw size={14} />} loading={busy === 'sync'} onClick={() => void syncNow()}>
              同步提醒
            </Button>
          </div>
        }
      
    >

      {showRules && rules ? (
        <Card padded>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-[220px] flex-1 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold text-slate-800">自动提醒总开关</div>
                  <div className="mt-0.5 text-[11.5px] text-slate-500">关闭后不再自动生成新提醒，已有通知仍可查看。</div>
                </div>
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand"
                  checked={rules.enabled}
                  disabled={savingRules}
                  onChange={(event) => void saveRules({ enabled: event.target.checked })}
                  aria-label="自动提醒总开关"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                {ruleToggles.map((item) => (
                  <label key={item.key} className="flex cursor-pointer items-center gap-2 rounded-ctl border border-line/70 px-2.5 py-1.5 text-[12px] text-slate-600">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-brand"
                      checked={Boolean(rules[item.key])}
                      disabled={!rules.enabled || savingRules}
                      onChange={(event) => void saveRules({ [item.key]: event.target.checked } as Partial<NotificationRules>)}
                    />
                    {item.label}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-[12px] text-slate-500">
                提前提醒天数
                <input
                  type="number"
                  min={0}
                  max={60}
                  className="input mt-1 block h-8 w-[92px]"
                  defaultValue={rules.advanceDays}
                  disabled={!rules.enabled || savingRules}
                  onBlur={(event) => {
                    const value = Number(event.target.value)
                    if (Number.isFinite(value) && value !== rules.advanceDays) void saveRules({ advanceDays: value })
                  }}
                />
              </label>
              <label className="text-[12px] text-slate-500">
                「稍后提醒」时长（小时）
                <input
                  type="number"
                  min={1}
                  max={720}
                  className="input mt-1 block h-8 w-[110px]"
                  defaultValue={rules.snoozeHours}
                  disabled={savingRules}
                  onBlur={(event) => {
                    const value = Number(event.target.value)
                    if (Number.isFinite(value) && value !== rules.snoozeHours) void saveRules({ snoozeHours: value })
                  }}
                />
              </label>
            </div>
          </div>
        </Card>
      ) : null}

      {syncLogs.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-ctl border border-line/70 bg-raised/50 px-3 py-2 text-[12px] text-slate-500">
          <span>最近同步：{formatDateTime(syncLogs[0].startedAt)}</span>
          <Badge tone={syncLogs[0].status === 'success' ? 'ok' : 'danger'}>
            {syncLogs[0].status === 'success' ? `成功，新增 ${syncLogs[0].createdCount} 条` : '失败，可重试'}
          </Badge>
          {syncLogs[0].error ? <span className="text-rose-600">{syncLogs[0].error}</span> : null}
          {syncLogs.length > 1 ? <span>历史记录 {syncLogs.length} 条</span> : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs<Filter>
          ariaLabel="通知筛选"
          value={filter}
          onChange={setFilter}
          items={[
            { value: 'unread', label: '未读' },
            { value: 'all', label: '全部' },
            { value: 'muted', label: '已静音' },
            { value: 'invalid', label: '已失效' }
          ]}
        />
        <span className="text-[12px] text-slate-500">当前 {items.length} 条</span>
      </div>

      {loading ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((item) => (
            <Skeleton key={item} className="h-[76px]" />
          ))}
        </div>
      ) : error ? (
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <Badge tone="danger">读取失败</Badge>
          <div className="text-[13px] text-slate-500">{error}</div>
          <Button onClick={() => void load(false)}>重试</Button>
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState icon={Bell} title="没有提醒" description="切换上方筛选查看其他状态，或点击「同步提醒」按当前业务数据重新生成。" />
        </Card>
      ) : (
        <div className="space-y-2">
          {items.map((item) => {
            const inactive = item.invalid
            return (
              <Card key={item.id} padded className={inactive ? 'opacity-70' : ''}>
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={item.kind === 'quality' ? 'danger' : item.kind === 'inventory' ? 'warn' : 'cyan'}>
                        {KIND_LABEL[item.kind] ?? '提醒'}
                      </Badge>
                      {!item.isRead && !inactive ? <Badge tone="blue">未读</Badge> : null}
                      {item.muted ? <Badge tone="muted">已静音</Badge> : null}
                      {inactive ? <Badge tone="muted">源记录已删除</Badge> : null}
                      <span className="text-[14px] font-medium text-slate-800">{item.title}</span>
                    </div>
                    {item.body ? <div className="mt-1 text-[12px] leading-5 text-slate-500">{item.body}</div> : null}
                    <div className="num mt-1 text-[11px] text-slate-400">{formatDateTime(item.createdAt)}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!inactive && item.route ? (
                      <Button
                        size="sm"
                        icon={<ExternalLink size={13} />}
                        onClick={() => {
                          if (!item.isRead) void window.api.business.notifications.setRead(item.id, true)
                          navigate(item.route as string)
                        }}
                      >
                        打开
                      </Button>
                    ) : null}
                    {!inactive ? (
                      <>
                        <IconButton
                          icon={Check}
                          label={item.isRead ? '标为未读' : '标为已读'}
                          variant="secondary"
                          size="sm"
                          loading={busy === `read:${item.id}`}
                          onClick={() =>
                            void runAction(`read:${item.id}`, () =>
                              unwrap(window.api.business.notifications.setRead(item.id, !item.isRead))
                            )
                          }
                        />
                        <IconButton
                          icon={Clock}
                          label={`${rules?.snoozeHours ?? 24} 小时内不再提醒`}
                          variant="secondary"
                          size="sm"
                          loading={busy === `snooze:${item.id}`}
                          onClick={() =>
                            void runAction(`snooze:${item.id}`, () =>
                              unwrap(window.api.business.notifications.snooze(item.id, rules?.snoozeHours ?? 24))
                            )
                          }
                        />
                        <IconButton
                          icon={BellOff}
                          label={item.muted ? '取消静音' : '静音'}
                          variant="secondary"
                          size="sm"
                          loading={busy === `mute:${item.id}`}
                          onClick={() =>
                            void runAction(`mute:${item.id}`, () =>
                              unwrap(window.api.business.notifications.mute(item.id, !item.muted))
                            )
                          }
                        />
                      </>
                    ) : null}
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}
    </PageTemplate>
  )
}