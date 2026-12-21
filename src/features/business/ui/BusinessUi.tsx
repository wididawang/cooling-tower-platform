import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Dialog } from '@renderer/components/ui'
import { toastError } from '@renderer/store/toastStore'

export interface FieldDef {
  name: string
  label: string
  type?: 'text' | 'textarea' | 'number' | 'date' | 'select'
  options?: { value: string; label: string }[]
  placeholder?: string
  required?: boolean
  wide?: boolean
  hint?: string
}

export interface CrudDialogProps {
  open: boolean
  title: string
  fields: FieldDef[]
  initial: Record<string, string>
  onClose: () => void
  onSubmit: (values: Record<string, string>) => Promise<void> | void
}

/** 业务模块通用表单弹窗：所有输入保持字符串，由页面自己负责数字/空值转换，空值不擅自补 0 */
export function CrudDialog({ open, title, fields, initial, onClose, onSubmit }: CrudDialogProps): JSX.Element {
  const [values, setValues] = useState<Record<string, string>>(initial)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) setValues(initial)
    // 打开弹窗时才用最新初值重置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const submit = async (): Promise<void> => {
    for (const field of fields) {
      if (field.required && !values[field.name]?.trim()) {
        toastError(`${field.label}不能为空`)
        return
      }
    }
    setSaving(true)
    try {
      await onSubmit(values)
      onClose()
    } catch (err) {
      toastError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      title={title}
      width={640}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void submit()}>
            保存
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.map((field) => (
          <label key={field.name} className={field.wide || field.type === 'textarea' ? 'sm:col-span-2' : ''}>
            <span className="mb-1 block text-[12px] text-slate-500">
              {field.label}
              {field.required ? <span className="text-[#ff9aa5]"> *</span> : null}
            </span>
            {field.type === 'textarea' ? (
              <textarea
                className="input min-h-[76px] w-full resize-y"
                value={values[field.name] ?? ''}
                placeholder={field.placeholder}
                onChange={(event) => setValues((prev) => ({ ...prev, [field.name]: event.target.value }))}
              />
            ) : field.type === 'select' ? (
              <select
                className="input w-full"
                value={values[field.name] ?? ''}
                onChange={(event) => setValues((prev) => ({ ...prev, [field.name]: event.target.value }))}
              >
                {(field.options ?? []).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input w-full"
                type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
                step={field.type === 'number' ? 'any' : undefined}
                value={values[field.name] ?? ''}
                placeholder={field.placeholder}
                onChange={(event) => setValues((prev) => ({ ...prev, [field.name]: event.target.value }))}
              />
            )}
            {field.hint ? <span className="mt-1 block text-[11px] text-slate-400">{field.hint}</span> : null}
          </label>
        ))}
      </div>
    </Dialog>
  )
}

export function SectionCard({ title, description, actions, children }: { title: string; description?: string; actions?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <section className="tech-panel">
      <div className="panel-header">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 h-4 w-[3px] shrink-0 rounded-full bg-gradient-to-b from-brand to-info" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-primary">{title}</h2>
            {description ? <div className="mt-0.5 text-[12px] leading-5 text-secondary">{description}</div> : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <div className="p-4">{children}</div>
    </section>
  )
}

export function parseOptionalNumber(raw: string | undefined): number | null {
  const text = (raw ?? '').trim()
  if (!text) return null
  const value = Number(text)
  if (!Number.isFinite(value)) throw new Error('请输入有效数字')
  return value
}

export function parseNumber(raw: string | undefined, fallback = 0): number {
  const value = parseOptionalNumber(raw)
  return value ?? fallback
}

export function optionalText(raw: string | undefined): string | null {
  const text = (raw ?? '').trim()
  return text ? text : null
}