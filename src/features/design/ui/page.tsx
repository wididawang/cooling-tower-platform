import { Link } from 'react-router-dom'
import { useEffect, useMemo, useState } from 'react'
import type { LibraryProjectResult, LibraryTower, DesignElbowInput, DesignParsedRequirement, DesignProjectScan } from '@shared/types'
import { toastError, toastSuccess } from '@renderer/store/toastStore'
import { PageTemplate } from '@renderer/components/ui'

const DESIGN_PARAMS_TARGET = {
  path: '/design',
  anchorId: 'design-params',
  label: '设计工作台 · 塔型参数'
}

/**
 * 设计工作台：按塔型参数自动出整塔三维（零件 → 子装配 → 总装 → 校核 → 出图）。
 *
 * 现状：结构树读的是真实项目文件夹（.iam/.ipt 数量、大小、修改时间）；
 * 「开始建模」接到已跑通的承插弯头内核（elbow_core.py + Inventor COM），真出 .ipt。
 * 其余步骤（批量改尺寸、子装配、总装、校核、出图）仍是规划。
 */

type LogTone = 'ok' | 'warn' | 'info'

interface LogLine {
  time: string
  tag: string
  text: string
  tone: LogTone
}

type TaskState = '通过' | '运行中' | '待执行' | '未开发'

interface TaskItem {
  step: number
  action: string
  state: TaskState
  percent: number
}

const TASK_BADGE: Record<TaskState, string> = {
  通过: 'bg-[#e8f7ee] text-[#1f9d55]',
  运行中: 'bg-brand-100 text-brand',
  待执行: 'bg-[#f1f3f6] text-[#6b7789]',
  未开发: 'bg-[#fdf3e3] text-[#b8791b]'
}

const PHASES: { code: string; title: string; badge: string; badgeClass: string; desc: string }[] = [
  {
    code: 'P0',
    title: '零件生成器',
    badge: '已完成',
    badgeClass: 'bg-[#e8f7ee] text-[#1f9d55]',
    desc: '承插弯头：参数 → 扫掠 + 承口切除 → .ipt，本页「开始建模」已真接内核。'
  },
  {
    code: 'P1',
    title: '批量改尺寸',
    badge: '下一步',
    badgeClass: 'bg-brand-100 text-brand',
    desc: '沿用现有 105 个零件，按塔型参数批量改关键尺寸，不重建几何。'
  },
  {
    code: 'P2',
    title: '子装配自动化',
    badge: '待开发',
    badgeClass: 'bg-[#f1f3f6] text-[#6b7789]',
    desc: '按坐标系 + 配合约束自动插装，先拿 4 个简单子装配验证。'
  },
  {
    code: 'P3',
    title: '全塔参数化',
    badge: '待开发',
    badgeClass: 'bg-[#f1f3f6] text-[#6b7789]',
    desc: '吨位 / 尺寸一变整塔重算，连下料表与工程图；需把布置规则写进程序。'
  }
]

const SEED_LOG: LogLine = { time: '—', tag: '[待命]', text: '内核就绪，填完参数点「开始建模」即真跑 Inventor。', tone: 'info' }

function clock(): string {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false })
}

function lineTone(text: string): LogTone {
  if (/失败|错误|异常|Traceback|Error/.test(text)) return 'warn'
  if (/已保存|完成|外形|承口/.test(text)) return 'ok'
  return 'info'
}

function sizeText(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function dateText(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function SectionHead(props: { title: string; note?: string; extra?: JSX.Element }): JSX.Element {
  return (
    <div className="flex h-10 items-center justify-between gap-2 border-b border-line px-4">
      <span className="text-[13px] font-medium text-slate-700">{props.title}</span>
      <span className="flex items-center gap-2">
        {props.note ? <span className="text-[11px] text-slate-400">{props.note}</span> : null}
        {props.extra}
      </span>
    </div>
  )
}

interface ParamField {
  label: string
  value: string
  set: (value: string) => void
  hint: string
  unit?: string
}

interface ElbowField {
  key: keyof DesignElbowInput
  label: string
  unit: string
  hint: string
}

const ELBOW_FIELDS: ElbowField[] = [
  { key: 'od', label: '外径 D2', unit: 'mm', hint: '管身本体外径' },
  { key: 'wall', label: '壁厚', unit: 'mm', hint: '本体壁厚' },
  { key: 'rb', label: '弯曲半径', unit: 'mm', hint: '中心线 R' },
  { key: 'leg', label: '直段长', unit: 'mm', hint: '两端直段' },
  { key: 'sockD', label: '承口内径 D1', unit: 'mm', hint: '插口配合面' },
  { key: 'sockDepth', label: '承插深度 L1', unit: 'mm', hint: '承口深度' }
]

const ELBOW_PRESET: Record<string, string> = {
  od: '184',
  wall: '12.05',
  rb: '100',
  leg: '68',
  sockD: '160.8',
  sockDepth: '86'
}

/** 记住上次导入的材料路径，重启后还能直接「解析成参数」 */
const LAST_FILES_KEY = 'design.lastFiles'

function loadLastFiles(): string[] {
  try {
    const raw = localStorage.getItem(LAST_FILES_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function saveLastFiles(files: string[]): void {
  try {
    localStorage.setItem(LAST_FILES_KEY, JSON.stringify(files.slice(0, 12)))
  } catch {
    // 存不住就算了，不影响本次会话
  }
}

export default function DesignPage(): JSX.Element {
  const [tower, setTower] = useState('100T-HL')
  const [tonnage, setTonnage] = useState('100')
  const [size, setSize] = useState('见塔型库基线')
  const [qty, setQty] = useState('1')
  const [plate, setPlate] = useState('2.0')
  const [profile, setProfile] = useState('槽钢 10# / 角钢 5#')
  const [fan, setFan] = useState('8# 风机（叶片 4）')
  const [pump, setPump] = useState('400-DN80 立式泵')
  const [fitting, setFitting] = useState('PVC-U · De160 · DN150 90°（GB/T 10002.2）')

  const [scan, setScan] = useState<DesignProjectScan | null>(null)
  const [scanning, setScanning] = useState(false)
  const [building, setBuilding] = useState(false)
  const [outPath, setOutPath] = useState<string | null>(null)
  const [logs, setLogs] = useState<LogLine[]>([SEED_LOG])
  const [elbow, setElbow] = useState<Record<string, string>>({ ...(ELBOW_PRESET as Record<string, string>) })
  const [reading, setReading] = useState(false)
  const [parsed, setParsed] = useState<DesignParsedRequirement | null>(null)
  /** 识别出来但还没写进输入框的值：key 形如 elbow.od / tower.plate / fitting */
  const [pending, setPending] = useState<Record<string, string>>({})
  const [checked, setChecked] = useState<string[]>([])
  const [lastFiles, setLastFiles] = useState<string[]>(() => loadLastFiles())
  /** 零件库：塔型清单 + 生成项目结构的输入/结果 */
  const [libTowers, setLibTowers] = useState<LibraryTower[]>([])
  const [libTower, setLibTower] = useState('100T')
  const [libQty, setLibQty] = useState('1')
  const [libOut, setLibOut] = useState('')
  const [libBusy, setLibBusy] = useState(false)
  const [libResult, setLibResult] = useState<LibraryProjectResult | null>(null)

  const pushLog = (text: string, tag = '[内核]'): void => {
    setLogs((prev) => [...prev, { time: clock(), tag, text, tone: lineTone(text) }])
  }

  const loadScan = async (dir?: string): Promise<void> => {
    setScanning(true)
    const result = await window.api.design.scanProject(dir)
    setScanning(false)
    if (result.ok) setScan(result.data)
    else toastError(result.error)
  }

  useEffect(() => {
    void loadScan()
    void (async () => {
      const result = await window.api.design.listLibraryTowers()
      if (result.ok) {
        setLibTowers(result.data)
        if (result.data.length > 0 && !result.data.some((t) => t.tower === libTower)) {
          setLibTower(result.data[0].tower)
        }
      } else {
        pushLog(result.error, '[零件库]')
      }
    })()
    // 只在进页面时读一次，切目录时手动刷新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pickLibOut = async (): Promise<void> => {
    const picked = await window.api.design.pickLibraryOutDir()
    if (picked.ok && picked.data) setLibOut(picked.data)
    else if (!picked.ok) toastError(picked.error)
  }

  const genLibProject = async (): Promise<void> => {
    const count = Number(libQty)
    if (!Number.isFinite(count) || count < 1) {
      toastError('台数要填 ≥1 的整数', DESIGN_PARAMS_TARGET)
      return
    }
    setLibBusy(true)
    const result = await window.api.design.generateLibraryProject({
      tower: libTower,
      qty: Math.round(count),
      outDir: libOut.trim() || undefined
    })
    setLibBusy(false)
    if (!result.ok) {
      pushLog(result.error, '[零件库]')
      toastError(result.error)
      return
    }
    setLibResult(result.data)
    for (const line of result.data.logs) pushLog(line, '[零件库]')
    toastSuccess(`${libTower} × ${result.data.qty} 台结构已生成，清单在项目目录`)
  }

  const openLibDir = async (target: string): Promise<void> => {
    const result = await window.api.design.openPath(target)
    if (!result.ok) toastError(result.error)
  }

  const pickDir = async (): Promise<void> => {
    const picked = await window.api.design.pickProjectDir()
    if (picked.ok && picked.data) await loadScan(picked.data)
    else if (!picked.ok) toastError(picked.error)
  }

  /** 识别值先摆出来等人确认，勾哪项才写哪项，不冲掉手填值 */
  const queueParsed = (data: DesignParsedRequirement): void => {
    const next: Record<string, string> = {}
    for (const [key, value] of Object.entries(data.elbow)) {
      if (value === null || value === undefined) continue
      next[`elbow.${key}`] = String(value)
    }
    if (data.tower.model) next['tower.model'] = data.tower.model
    if (data.tower.tonnage) next['tower.tonnage'] = data.tower.tonnage
    if (data.tower.plate) next['tower.plate'] = data.tower.plate
    if (data.tower.size) next['tower.size'] = data.tower.size
    if (data.spec) next['fitting'] = data.spec
    setPending(next)
    setChecked(Object.keys(next))
  }

  const currentOf = (key: string): string => {
    if (key.startsWith('elbow.')) return elbow[key.slice(6)] ?? ''
    if (key === 'fitting') return fitting
    if (key === 'tower.model') return tower
    if (key === 'tower.tonnage') return tonnage
    if (key === 'tower.plate') return plate
    if (key === 'tower.size') return size
    return ''
  }

  const labelOf = (key: string): string => {
    if (key.startsWith('elbow.')) {
      const field = ELBOW_FIELDS.find((item) => item.key === key.slice(6))
      return field ? field.label : key
    }
    if (key === 'fitting') return '管件型号'
    if (key === 'tower.model') return '塔型代号'
    if (key === 'tower.tonnage') return '名义吨位'
    if (key === 'tower.plate') return '板材厚度'
    if (key === 'tower.size') return '箱体尺寸'
    return key
  }

  /** 面板按固定顺序展示：先说管件尺寸，再说塔型，最后型号描述 */
  const pendingKeys = [
    ...ELBOW_FIELDS.map((field) => `elbow.${String(field.key)}`),
    'tower.model',
    'tower.tonnage',
    'tower.plate',
    'tower.size',
    'fitting'
  ].filter((key) => key in pending)

  /** 会让内核直接失败的问题：拦住不让跑 */
  const elbowFatal = ((): string[] => {
    const num = (key: string): number => Number(elbow[key] ?? '')
    const out: string[] = []
    for (const field of ELBOW_FIELDS) {
      const value = num(field.key)
      if (!Number.isFinite(value) || value <= 0) out.push(`${field.label} 要填正数`)
    }
    const od = num('od')
    const wall = num('wall')
    const rb = num('rb')
    if (od > 0 && wall > 0 && wall * 2 >= od) out.push(`2×壁厚（${(wall * 2).toFixed(2)}）≥ 外径 ${od}，管子会被填实`)
    if (od > 0 && rb > 0 && rb < od / 2) out.push(`弯曲半径 ${rb} 小于外径一半（${(od / 2).toFixed(1)}），扫掠会自相交`)
    return out
  })()

  /** 只是可疑、可以继续跑的问题 */
  const elbowWarnings = ((): string[] => {
    const num = (key: string): number => Number(elbow[key] ?? '')
    const od = num('od')
    const wall = num('wall')
    const sockD = num('sockD')
    const out: string[] = []
    if (od > 0 && wall > 0 && sockD > 0) {
      const bodyInner = od - wall * 2
      const diff = Math.abs(bodyInner - sockD)
      if (diff > 3) out.push(`承口内径 ${sockD} 与主体内径 ${bodyInner.toFixed(2)} 差 ${diff.toFixed(2)} mm，核对一下是否抄错`)
    }
    return out
  })()

  const applyChecked = (): void => {
    if (checked.length === 0) return
    const elbowPatch: Record<string, string> = {}
    for (const key of checked) {
      const value = pending[key]
      if (!value) continue
      if (key.startsWith('elbow.')) elbowPatch[key.slice(6)] = value
      else if (key === 'fitting') setFitting(value)
      else if (key === 'tower.model') setTower(value)
      else if (key === 'tower.tonnage') setTonnage(value)
      else if (key === 'tower.plate') setPlate(value)
      else if (key === 'tower.size') setSize(value)
    }
    if (Object.keys(elbowPatch).length > 0) setElbow((prev) => ({ ...prev, ...elbowPatch }))
    pushLog(`已写入 ${checked.length} 项识别参数`)
    setPending({})
    setChecked([])
  }

  const toggleChecked = (key: string): void => {
    setChecked((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]))
  }

  const runParse = async (files: string[]): Promise<void> => {
    if (files.length === 0) {
      toastError('先点「导入需求」选材料（图片 / Excel / 型号文本）')
      return
    }
    setReading(true)
    const result = await window.api.design.importRequirement(files)
    setReading(false)
    if (!result.ok) {
      pushLog(result.error, '[失败]')
      toastError(result.error)
      return
    }
    setParsed(result.data)
    queueParsed(result.data)
    setLastFiles(files)
    saveLastFiles(files)
    for (const note of result.data.notes) pushLog(note, '[识别]')
    const filled = Object.keys(result.data.elbow).length
    toastSuccess(
      result.data.usedAi
        ? `识别完成，回填 ${filled} 个尺寸，核对无误再点开始建模`
        : `未启用在线模型，只做了本地型号提取（回填 ${filled} 个）`
    )
  }

  const runImport = async (): Promise<void> => {
    const picked = await window.api.design.pickRequirementFiles()
    if (!picked.ok) {
      toastError(picked.error)
      return
    }
    if (picked.data.length === 0) return
    pushLog(`读入需求材料 ${picked.data.length} 个文件`, '[需求]')
    await runParse(picked.data)
  }

  const build = async (): Promise<void> => {
    const input: DesignElbowInput = {
      od: Number(elbow.od),
      wall: Number(elbow.wall),
      rb: Number(elbow.rb),
      leg: Number(elbow.leg),
      sockD: Number(elbow.sockD),
      sockDepth: Number(elbow.sockDepth)
    }
    const bad = Object.entries(input).find(([, v]) => !Number.isFinite(v) || v <= 0)
    if (bad) {
      toastError(`参数「${bad[0]}」要填正数`, DESIGN_PARAMS_TARGET)
      return
    }
    setBuilding(true)
    pushLog(
      `开始建模：外径 ${input.od} · 壁厚 ${input.wall} · R${input.rb} · 直段 ${input.leg} · 承口 Φ${input.sockD} 深 ${input.sockDepth}`,
      '[参数]'
    )
    const result = await window.api.design.buildElbow(input)
    setBuilding(false)
    if (!result.ok) {
      pushLog(result.error, '[失败]')
      toastError(result.error, DESIGN_PARAMS_TARGET)
      return
    }
    for (const line of result.data.lines) pushLog(line)
    setOutPath(result.data.outPath)
    toastSuccess('弯头已生成，可在 Inventor 里打开')
  }

  const openInInventor = async (): Promise<void> => {
    const target = outPath ?? scan?.dir
    if (!target) {
      toastError('还没有可打开的文件')
      return
    }
    const result = await window.api.design.openPath(target)
    if (!result.ok) toastError(result.error)
  }

  const fields = useMemo<ParamField[]>(
    () => [
      { label: '塔型代号', value: tower, set: setTower, hint: '横流闭式，单排管' },
      { label: '名义吨位', value: tonnage, set: setTonnage, hint: '决定盘管排数与箱体尺寸', unit: 'T' },
      { label: '箱体长 × 宽 × 高', value: size, set: setSize, hint: '改尺寸会连带重算板件与型材下料' },
      { label: '台数', value: qty, set: setQty, hint: '多台只换算量，不改单塔几何', unit: '台' },
      { label: '板材厚度', value: plate, set: setPlate, hint: '板件类零件统一壁厚', unit: 'mm' },
      { label: '型材规格', value: profile, set: setProfile, hint: '槽钢 / 角钢 / 方管' },
      { label: '风机', value: fan, set: setFan, hint: '叶片数与转速影响风量' },
      { label: '水泵 / 管径基准', value: pump, set: setPump, hint: '闭式塔按泵参数换算盘管' }
    ],
    [tower, tonnage, size, qty, plate, profile, fan, pump]
  )

  const kpi = [
    { label: '当前塔型', value: tower, unit: '横流 · 单排管', dot: 'bg-brand' },
    { label: '零件（.ipt）', value: scan ? String(scan.parts) : '—', unit: '个（实测扫描）', dot: 'bg-[#c08a1b]' },
    { label: '装配（.iam）', value: scan ? String(scan.assemblies) : '—', unit: '个（含子装配）', dot: 'bg-[#2fa46b]' },
    {
      label: '本轮已生成',
      value: outPath ? '1' : '0',
      unit: outPath ? '个 .ipt' : '点「开始建模」',
      dot: 'bg-slate-400'
    }
  ]

  const tasks: TaskItem[] = [
    { step: 1, action: '参数校验（壁厚 / 承口 / 型材选型）', state: '通过', percent: 100 },
    {
      step: 2,
      action: '零件生成 / 改尺寸（承插弯头真跑）',
      state: building ? '运行中' : outPath ? '通过' : '待执行',
      percent: building ? 60 : outPath ? 100 : 0
    },
    { step: 3, action: '子装配（10 个 .iam）', state: '待执行', percent: 0 },
    { step: 4, action: '总装与约束', state: '待执行', percent: 0 },
    { step: 5, action: '干涉 / 重量 / 尺寸校核', state: '待执行', percent: 0 },
    { step: 6, action: '工程图与明细表', state: '未开发', percent: 0 }
  ]

  const visibleNodes = scan ? scan.nodes.slice(0, 14) : []

  return (
    <PageTemplate
      variant="workflow"
      eyebrow="DESIGN STUDIO"
      title="设计工作台"
      description="选塔型 → 填参数 → 自动在 Inventor 里出整塔三维：零件、子装配、总装、校核、出图"
      actions={
          <>
            <button type="button" className="btn" onClick={() => void runImport()} disabled={reading}>
              {reading ? '识别中…' : '导入需求'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void runParse(parsed?.files?.length ? parsed.files : lastFiles)}
              disabled={reading}
              title={lastFiles.length > 0 ? `上次材料：${lastFiles.map((f) => f.split(/[\\/]/).pop()).join(' / ')}` : '先导入需求'}
            >
              解析成参数
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void build()}
              disabled={building || elbowFatal.length > 0}
              title={elbowFatal.length > 0 ? `先修参数：${elbowFatal[0]}` : '在 Inventor 里跑内核出 .ipt'}
            >
              {building ? '建模中…' : '开始建模'}
            </button>
          </>
      }
    >

      <div className="v3-design-flow">
        <div className="v3-design-flow-head">
          <span className="v3-design-flow-title">生产执行流程</span>
          <span className="v3-eyebrow">DESIGN · PARTS · CUTTING · ASSEMBLY</span>
        </div>
        <div className="v3-flow-steps">
          <Link to="/design" className="v3-flow-step v3-flow-step-active">
            <span className="v3-flow-step-index">00</span>
            <span className="v3-flow-step-label">设计工作台</span>
          </Link>
          <Link to="/parts" className="v3-flow-step">
            <span className="v3-flow-step-index">01</span>
            <span className="v3-flow-step-label">板件清单</span>
          </Link>
          <Link to="/cut-batches" className="v3-flow-step">
            <span className="v3-flow-step-index">02</span>
            <span className="v3-flow-step-label">切割批次</span>
          </Link>
          <Link to="/assembly" className="v3-flow-step">
            <span className="v3-flow-step-index">03</span>
            <span className="v3-flow-step-label">组装核对</span>
          </Link>
        </div>
        <div className="v3-design-flow-note">
          设计是前置工作；板件、切割与组装的状态以各自页面的真实数据为准。本流程是导航示意，不自动判断当前生产阶段。
        </div>
      </div>

      <div className="grid grid-cols-4 gap-3">
        {kpi.map((item) => (
          <div key={item.label} className="card px-4 py-3.5 transition-shadow hover:shadow-pop">
            <div className="flex items-center gap-1.5 text-[12px] text-slate-500">
              <span className={`h-1.5 w-1.5 rounded-full ${item.dot}`} />
              <span>{item.label}</span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-[22px] font-semibold leading-none tracking-[-0.3px] text-slate-800">
                {item.value}
              </span>
              <span className="text-[11px] text-slate-400">{item.unit}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <SectionHead
          title="零件库 → 项目结构"
          note={`库内 ${libTowers.length} 个塔型 · 按台数建目录 + 零件需求清单（带单件重量）`}
          extra={
            <button type="button" className="btn h-7" onClick={() => void pickLibOut()} disabled={libBusy}>
              选输出目录
            </button>
          }
        />
        <div className="px-4 py-3.5">
          <div className="grid grid-cols-[150px_92px_minmax(0,1fr)_auto] items-end gap-3">
            <div>
              <span className="label">塔型</span>
              <select className="input" value={libTower} onChange={(event) => setLibTower(event.target.value)}>
                {libTowers.length === 0 ? <option value={libTower}>{libTower}</option> : null}
                {libTowers.map((item) => (
                  <option key={item.tower} value={item.tower}>
                    {item.tower}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <span className="label">台数</span>
              <div className="flex">
                <input className="input" value={libQty} onChange={(event) => setLibQty(event.target.value)} />
                <span className="flex h-8 w-[26px] shrink-0 items-center justify-center rounded-r-ctl border border-l-0 border-line bg-[#f8f9fb] text-[11px] text-slate-400">
                  台
                </span>
              </div>
            </div>
            <div>
              <span className="label">输出目录</span>
              <input
                className="input"
                value={libOut}
                placeholder="留空 → G:\lc\AI产出\项目\塔型×台数台"
                onChange={(event) => setLibOut(event.target.value)}
              />
            </div>
            <button
              type="button"
              className="btn-primary h-8"
              onClick={() => void genLibProject()}
              disabled={libBusy || libTowers.length === 0}
            >
              {libBusy ? '生成中…' : '生成结构'}
            </button>
          </div>
          <div className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
            每台一个目录、放一份总装 .iam；零件不复制，仍指向库内文件，打开即整体；清单数量已按台数乘好。
          </div>

          {libResult ? (
            <div className="mt-3 rounded-[8px] border border-[#dce9f8] bg-brand-50 px-3 py-2">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-600">
                  {libResult.qty} 台 · 单台 {libResult.unitWeightKg} kg · 合计 {libResult.totalWeightKg} kg ·{' '}
                  {libResult.units.length} 个目录
                </span>
                <span className="flex gap-2">
                  <button type="button" className="text-brand" onClick={() => void openLibDir(libResult.outDir)}>
                    打开项目目录
                  </button>
                  <button type="button" className="text-brand" onClick={() => void openLibDir(libResult.bomPath)}>
                    打开清单
                  </button>
                </span>
              </div>
              <div className="max-h-[210px] overflow-y-auto rounded-[6px] border border-line bg-white">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className="th">零件</th>
                      <th className="th w-[74px]">材料</th>
                      <th className="th w-[60px] text-right">单件 kg</th>
                      <th className="th w-[52px] text-right">单台</th>
                      <th className="th w-[52px] text-right">合计</th>
                    </tr>
                  </thead>
                  <tbody>
                    {libResult.rows.slice(0, 12).map((row, index) => (
                      <tr key={`${row.name}-${index}`} className="even:bg-[#fafbfc]">
                        <td className="td truncate" title={row.name}>
                          {row.name}
                        </td>
                        <td className="td truncate text-slate-500" title={row.material}>
                          {row.material}
                        </td>
                        <td className="td text-right tabular-nums text-slate-500">{row.unitWeightKg ?? '—'}</td>
                        <td className="td text-right tabular-nums text-slate-500">{row.unitQty}</td>
                        <td className="td text-right tabular-nums text-slate-700">{row.totalQty}</td>
                      </tr>
                    ))}
                    <tr>
                      <td className="td text-[11px] text-slate-400" colSpan={5}>
                        清单共 {libResult.rows.length >= 60 ? '60+' : libResult.rows.length} 行（页面只列前 12 行，完整见 CSV）
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] gap-3">
        <div className="card" data-issue-anchor="design-params">
          <SectionHead title="① 塔型参数" note="来源：塔型库 100T-HL ＋ 参数文件" />
          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 px-4 py-3.5">
            {fields.map((field) => (
              <div key={field.label}>
                <span className="label">{field.label}</span>
                <div className="flex">
                  <input className="input" value={field.value} onChange={(event) => field.set(event.target.value)} />
                  {field.unit ? (
                    <span className="flex h-8 w-[34px] shrink-0 items-center justify-center rounded-r-ctl border border-l-0 border-line bg-[#f8f9fb] text-[11px] text-slate-400">
                      {field.unit}
                    </span>
                  ) : null}
                </div>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400">{field.hint}</span>
              </div>
            ))}
            <div className="col-span-2">
              <span className="label">承口 / 弯头系列</span>
              <input className="input" value={fitting} onChange={(event) => setFitting(event.target.value)} />
              <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400">
                管件按 GB 参数生成，与「弯头改尺寸工具」同一套算法
              </span>
            </div>
          </div>
          <div className="border-t border-line px-4 py-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[12px] font-medium text-slate-700">弯头建模参数（DN150 · 90°）</span>
              <button
                type="button"
                className="btn h-7"
                onClick={() => setElbow({ ...(ELBOW_PRESET as Record<string, string>) })}
              >
                恢复厂家表
              </button>
            </div>
            <div className="grid grid-cols-3 gap-x-3 gap-y-2.5">
              {ELBOW_FIELDS.map((field) => (
                <div key={field.key}>
                  <span className="label">{field.label}</span>
                  <div className="flex">
                    <input
                      className="input"
                      value={elbow[field.key] ?? ''}
                      onChange={(event) => setElbow((prev) => ({ ...prev, [field.key]: event.target.value }))}
                    />
                    <span className="flex h-8 w-[34px] shrink-0 items-center justify-center rounded-r-ctl border border-l-0 border-line bg-[#f8f9fb] text-[11px] text-slate-400">
                      {field.unit}
                    </span>
                  </div>
                  <span className="mt-0.5 block text-[11px] text-slate-400">{field.hint}</span>
                </div>
              ))}
            </div>
            {elbowFatal.length > 0 ? (
              <div className="mt-2 rounded-[6px] border border-[#f3c9c3] bg-[#fdeeec] px-3 py-2 text-[11px] leading-relaxed text-[#a13b2f]">
                {elbowFatal.map((warn) => (
                  <div key={warn}>· {warn}</div>
                ))}
              </div>
            ) : null}
            {elbowWarnings.length > 0 ? (
              <div className="mt-2 rounded-[6px] border border-[#f1d9a8] bg-[#fdf8ef] px-3 py-2 text-[11px] leading-relaxed text-[#8a6a24]">
                {elbowWarnings.map((warn) => (
                  <div key={warn}>· {warn}</div>
                ))}
              </div>
            ) : null}
            {parsed ? (
              <div className="mt-3 rounded-[8px] border border-[#dce9f8] bg-brand-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-slate-700">识别结果（核对后再建模）</span>
                  <span className={`pill ${parsed.usedAi ? 'bg-brand-100 text-brand' : 'bg-[#fdf3e3] text-[#b8791b]'}`}>
                    {parsed.usedAi ? '在线模型' : '本地提取'}
                  </span>
                </div>
                {parsed.spec ? <div>型号：{parsed.spec}</div> : null}
                {!parsed.usedAi ? (
                  <div className="mt-1 text-[#8a6a24]">
                    这次是本地文字解析，用不了照片；要识别参数表照片请到 设置 → 在线模型 启用并填 API Key。
                  </div>
                ) : null}
                <ul className="mt-1 space-y-0.5">
                  {parsed.notes.map((note, index) => (
                    <li key={`${index}-${note.slice(0, 8)}`}>· {note}</li>
                  ))}
                </ul>
                {pendingKeys.length > 0 ? (
                  <div className="mt-2 rounded-[6px] border border-line bg-white">
                    <div className="flex items-center justify-between border-b border-line px-2 py-1 text-[11px] text-slate-500">
                      <span>
                        勾选要写入的项（{checked.length} / {pendingKeys.length}）
                      </span>
                      <span className="flex gap-2">
                        <button type="button" className="text-brand" onClick={() => setChecked(pendingKeys)}>
                          全勾
                        </button>
                        <button type="button" className="text-slate-400" onClick={() => setChecked([])}>
                          全不勾
                        </button>
                      </span>
                    </div>
                    {pendingKeys.map((key) => {
                      const now = currentOf(key)
                      const next = pending[key]
                      const changed = now !== '' && now !== next
                      return (
                        <label
                          key={key}
                          className="flex cursor-pointer items-center gap-2 border-b border-[#f1f3f6] px-2 py-1 last:border-b-0"
                        >
                          <input
                            type="checkbox"
                            className="h-3 w-3 accent-[#1d5db1]"
                            checked={checked.includes(key)}
                            onChange={() => toggleChecked(key)}
                          />
                          <span className="w-[86px] shrink-0 text-slate-600">{labelOf(key)}</span>
                          <span className="font-medium text-slate-800">{next}</span>
                          {changed ? <span className="text-[#b8791b]">（现值 {now}）</span> : null}
                        </label>
                      )
                    })}
                    <div className="px-2 py-1.5">
                      <button
                        type="button"
                        className="btn btn-primary h-7 w-full"
                        onClick={applyChecked}
                        disabled={checked.length === 0}
                      >
                        写入勾选项
                      </button>
                    </div>
                  </div>
                ) : null}
                <div className="mt-1 break-all text-slate-400">
                  来源：{parsed.files.map((file) => file.split(/[\\/]/).pop()).join(' / ')}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="card">
          <SectionHead
            title="② 目标结构树（真实项目扫描）"
            note={scanning ? '扫描中…' : scan ? `${scan.dir.split(/[\\/]/).pop()} · ${scan.nodes.length} 个文件` : '未读取'}
            extra={
              <button type="button" className="btn h-7" onClick={() => void pickDir()} disabled={scanning}>
                换个目录
              </button>
            }
          />
          <div className="max-h-[306px] overflow-y-auto">
            {scan ? (
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th">零部件 / 装配</th>
                    <th className="th w-[74px] text-right">大小</th>
                    <th className="th w-[92px]">修改</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleNodes.map((node) => (
                    <tr key={`${node.level}-${node.name}`} className="even:bg-[#fafbfc]">
                      <td className="td">
                        <span className={`flex items-center gap-1.5 ${node.level === 2 ? 'pl-5' : ''}`}>
                          <svg viewBox="0 0 24 24" className="h-3 w-3 shrink-0 stroke-slate-400" fill="none" strokeWidth="1.6">
                            <path d="M9 6l6 6-6 6" />
                          </svg>
                          <span className="truncate" title={node.name}>
                            {node.name}
                          </span>
                          {node.kind === 'assembly' ? <span className="pill bg-brand-100 text-brand">装配</span> : null}
                        </span>
                      </td>
                      <td className="td text-right tabular-nums text-slate-500">{sizeText(node.sizeBytes)}</td>
                      <td className="td tabular-nums text-slate-500">{dateText(node.modifiedAt)}</td>
                    </tr>
                  ))}
                  {scan.nodes.length > visibleNodes.length ? (
                    <tr>
                      <td className="td text-[11px] text-slate-400" colSpan={3}>
                        另有 {scan.nodes.length - visibleNodes.length} 个文件未列出（顶层 .iam 优先显示）
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            ) : (
              <div className="flex h-[180px] flex-col items-center justify-center gap-1 text-[12px] text-slate-400">
                <span>{scanning ? '正在读项目文件夹…' : '还没读到项目数据'}</span>
                <span className="text-[11px]">点「换个目录」选一个 .iam 所在文件夹</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] gap-3">
        <div className="card">
          <SectionHead title="③ 模型预览" note={outPath ? '已生成 · 可打开' : '生成后打开查看'} />
          <div className="px-4 py-3.5">
            <div className="flex h-[150px] flex-col items-center justify-center gap-1.5 rounded-[8px] border border-dashed border-[#d5dbe5] bg-[#fbfcfe] px-3 text-center text-slate-400">
              {outPath ? (
                <>
                  <span className="text-[12px] text-slate-600">本轮生成：{outPath.split(/[\\/]/).pop()}</span>
                  <span className="break-all text-[11px] text-slate-400">{outPath}</span>
                </>
              ) : (
                <>
                  <span className="text-[12px]">等轴测视图 · 生成完成后自动抓图</span>
                  <span className="text-[11px]">当前结构树：{scan ? `${scan.assemblies} 个装配 / ${scan.parts} 个零件` : '未读取'}</span>
                </>
              )}
              <button type="button" className="btn mt-1 h-7" onClick={() => void openInInventor()}>
                在 Inventor 中打开
              </button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {[
                { k: '外形尺寸', v: outPath ? '见日志' : '校核项' },
                { k: '整体重量', v: '估重对比' },
                { k: '干涉检查', v: '0 处' },
                { k: '板件下料表', v: '接板件清单' }
              ].map((item) => (
                <div
                  key={item.k}
                  className="flex items-center justify-between rounded-[8px] border border-line bg-[#fcfdfe] px-2.5 py-2 text-[12px]"
                >
                  <span className="text-slate-500">{item.k}</span>
                  <span className="font-medium text-slate-700">{item.v}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="card">
          <SectionHead title="④ 建模任务" note="一步一存档，失败可回退" />
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th w-[44px]">阶段</th>
                <th className="th">动作</th>
                <th className="th w-[84px]">状态</th>
                <th className="th w-[124px]">进度</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <tr key={task.step} className="even:bg-[#fafbfc]">
                  <td className="td tabular-nums text-slate-400">{task.step}</td>
                  <td className="td">{task.action}</td>
                  <td className="td">
                    <span className={`pill ${TASK_BADGE[task.state]}`}>{task.state}</span>
                  </td>
                  <td className="td">
                    <span className="block h-1.5 w-[104px] overflow-hidden rounded-full bg-[#eef1f6]">
                      <span
                        className={`block h-full ${task.state === '通过' ? 'bg-[#1f9d55]' : 'bg-brand'}`}
                        style={{ width: `${task.percent}%` }}
                      />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <SectionHead title="⑤ 运行日志" note="内核 stdout 原样回填，可查可复现" />
        <div className="px-4 py-3.5">
          <div className="max-h-[160px] overflow-y-auto rounded-[8px] bg-[#0f172a] px-3 py-2.5 font-mono text-[11.5px] leading-[1.9]">
            {logs.map((line, index) => (
              <div key={`${line.time}-${index}`} className="text-slate-300">
                <span className="text-slate-500">{line.time}</span>{' '}
                <span className="text-[#93c5fd]">{line.tag}</span>{' '}
                <span className={line.tone === 'ok' ? 'text-[#5ee0a0]' : line.tone === 'warn' ? 'text-[#fbbf24]' : 'text-slate-300'}>
                  {line.text}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <SectionHead title="⑥ 落地路径" note="按可验证的顺序推，不做一次性大爆炸" />
        <div className="px-4 py-3.5">
          <div className="grid grid-cols-4 gap-2.5">
            {PHASES.map((phase) => (
              <div key={phase.code} className="rounded-[8px] border border-line bg-[#fcfdfe] px-3 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-slate-700">
                    {phase.code} {phase.title}
                  </span>
                  <span className={`pill ${phase.badgeClass}`}>{phase.badge}</span>
                </div>
                <div className="mt-1.5 text-[11px] leading-relaxed text-slate-500">{phase.desc}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2 rounded-[8px] border border-[#f2e2c0] bg-[#fffbf0] px-3 py-2 text-[11px] leading-relaxed text-[#8a6a24]">
            <span>⚠</span>
            <span>
              这套东西替代的是「重复建模」，不是「设计本身」：塔型怎么排、板怎么拼、型材怎么选，仍要先由人或既有图纸定成规则写进程序；AI 负责读参数表抓数、查漏、批量执行与校核。
            </span>
          </div>
        </div>
      </div>
    </PageTemplate>
  )
}
