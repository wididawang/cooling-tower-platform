export type ModuleStatus = 'available' | 'planned'

export interface ModuleGuide {
  name: string
  route: string | null
  status: ModuleStatus
  description: string
  precondition?: string
}

export interface HelpTopic {
  key: string
  title: string
  route: string
  purpose: string
  steps: string[]
  fields?: { name: string; desc: string }[]
  notes: string[]
}

export interface ShortcutItem {
  keys: string[]
  label: string
  desc: string
}

export interface GlossaryItem {
  term: string
  desc: string
}

export interface FaqItem {
  question: string
  answer: string
}

export interface ChangelogItem {
  version: string
  date: string
  title: string
  items: string[]
}

export interface RoadmapItem {
  title: string
  status: string
  reason: string
  precondition: string
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    key: 'selector',
    title: '智能选型',
    route: '/selector',
    purpose: '按「客户信息 → 产品选择 → 数量设置 → 资料匹配」四步生成采购方案。',
    steps: [
      '填写客户名称、项目名称、日期和备注。',
      '选择产品类别与冷却塔型号；资料不齐的型号会显示「待确认」，不会自动猜。',
      '设置塔数量，确认资料匹配情况后点「生成采购方案」进入方案页。'
    ],
    fields: [
      { name: '型号资料', desc: '工程资料库里按型号维护的单台用料与图纸；选型和计算都以所选型号的资料为准。' },
      { name: '塔数量', desc: '正整数，范围 1 到 9999 台。' }
    ],
    notes: ['选型计算在主进程完成，页面只展示结果；草稿会保存在本机。']
  },
  {
    key: 'library',
    title: '资料库',
    route: '/library',
    purpose: '统一管理 LCTERA 受管资料：文件夹目录、文件列表与文件元数据；文件副本存放在应用数据目录，不依赖电脑外部文件夹路径。',
    steps: [
      '在左侧文件夹目录树中点击「新建」创建文件夹，选中文件夹后可新建子文件夹、重命名、移动或删除。',
      '删除非空文件夹会先提示内部包含的资料数量并要求二次确认；删除只做软删除记录，不物理删除磁盘文件。',
      '中间区域可按文件名搜索、按文件类型筛选，并在列表视图和网格视图之间切换。',
      '点击文件行或文件卡片，右侧显示该文件的真实元数据；文件导入、预览和解析将在下一阶段接入。'
    ],
    fields: [
      { name: '文件夹数量角标', desc: '文件夹及全部子文件夹内的有效资料总数；当前文件夹下方还会显示直属资料数。' },
      { name: '所在目录', desc: '文件所属文件夹的完整路径，例如「项目资料 / 图纸」。' }
    ],
    notes: ['当前阶段只开放文件夹管理和文件列表展示，文件导入、预览、解析、项目关联资料库在后续阶段接入。']
  },
  {
    key: 'scheme',
    title: '采购方案',
    route: '/scheme',
    purpose: '展示智能选型生成的采购清单、CAD 图纸与 Inventor 模型位置，可人工调整后保存为客户订单。',
    steps: [
      '核对采购清单每行的规格、数量、单位和来源。',
      '可以直接改数量、删除行或手动添加物料，也可以恢复系统计算。',
      '确认无误后点「保存草稿」或「保存并确认」生成客户订单。'
    ],
    fields: [
      { name: '单台用量', desc: '来自所选型号的单台用料卡，是生产一台的用量；本单总量 = 单台用量 × 台数。' },
      { name: '总需求', desc: '单台用量 × 塔数量，保留 3 位小数；无法计算时不会当成 0。' }
    ],
    notes: ['人工调整只影响当前方案，不会写回工程资料库的用料卡。']
  },
  {
    key: 'engineering',
    title: '工程资料库',
    route: '/engineering',
    purpose: '直接打开 cooling-tower-library 技能页面（templates/tower-library.html），查看和维护冷却塔塔型采购清单与 CAD 图纸。',
    steps: [
      '页面从独立开发副本的 Skill 目录实时读取，更新 Skill 文件后点右上角「重新加载」或重新进入本页即可看到最新内容。',
      '页面顶部可切换「采购清单 / CAD 图纸」；在 LCTERA 客户端里新建塔型、编辑、删除、分类修改、导入 Excel 或恢复备份后会自动写回 Skill 文件（data/towers.json 与 templates/data/towers-data.js），页面底部显示同步中 / 已同步 / 同步失败可重试。',
      'Skill 文件被外部修改时不自动覆盖，弹窗让你选「用本机修改覆盖文件」或「采用 Skill 文件数据」，选择前都会先把本机数据存进「本机备份」。旧客户端或浏览器里仍保存在本机，可点「导出 JSON」备份。',
      '如果 Skill 目录或关键文件缺失，页面会显示缺失提示和「重新加载」按钮。'
    ],
    fields: [
      {
        name: '塔型采购清单',
        desc: 'cooling-tower-library Skill 的离线页面（入口 templates/tower-library.html），默认读取 G:\\LC\\AI产出\\冷却塔技术平台\\cooling-platform-技能页改造\\skills\\cooling-tower-library。'
      }
    ],
    notes: ['页面通过 lctera-skill:// 加载，只允许访问独立副本的 cooling-tower-library Skill 目录；客户端里的保存由主进程写回该 Skill 的 data/towers.json 与 templates/data/towers-data.js（固定路径、写前校验、哈希冲突保护、写前备份、失败回滚），不改动原工程资料库数据库和其它业务功能。']
  },
  {
    key: 'orders',
    title: '客户订单',
    route: '/orders',
    purpose: '查看和管理已经生成的客户订单；保存时锁定型号、用料、计算结果与图纸版本，之后资料库再改也不影响这张订单。',
    steps: [
      '按客户、创建日期、订单状态或塔型型号筛选订单。',
      '点任意订单查看详情；草稿可以继续修改调整，确认后锁定为已确认订单。',
      '可以复制历史订单为新订单重新计算，或导出采购清单 Excel。'
    ],
    fields: [
      { name: '订单状态', desc: '草稿 / 已确认 / 已取消；已确认订单保持保存时的快照，不受后续资料库修改影响。' },
      { name: '订单快照', desc: '保存当时锁定的型号、用料、计算结果与图纸清单。' }
    ],
    notes: ['导出只写 Excel 文件，不复制或移动工程文件。']
  },
  {
    key: 'settings',
    title: '系统设置',
    route: '/settings',
    purpose: '设置动态背景、主题皮肤、数据存储位置、工程资料库目录以及备份与恢复。',
    steps: [
      '外观设置：选择动态科技背景模式、主题皮肤和桌面背景。',
      '数据存储 / 工程资料库：查看数据库与数据目录，配置资料库、CAD 和 Inventor 目录。',
      '备份与恢复：立即备份、查看备份内容并安排恢复；恢复在下次启动时生效。'
    ],
    fields: [
      { name: '备份保留份数', desc: '按份数自动清理旧备份。' },
      { name: '恢复', desc: '恢复前会自动再备份当前数据库，不会直接覆盖当前数据。' }
    ],
    notes: ['数据存储位置修改需要显式操作并重启生效，程序不会静默切换路径。']
  },
  {
    key: 'help',
    title: '使用帮助',
    route: '/help',
    purpose: '查看当前模块的页面说明、字段口径、快捷键和常见问题。',
    steps: ['左侧选择要查看的页面主题。', '按 F1 可随时打开当前页面对应的帮助说明。'],
    notes: ['说明以本机实际功能为准。']
  }
]

export const MODULE_GUIDES: ModuleGuide[] = [
  { name: '智能选型', route: '/selector', status: 'available', description: '选择产品型号，生成采购方案。' },
  { name: '资料库', route: '/library', status: 'available', description: '受管资料的文件夹目录、文件列表与文件元数据。' },
  { name: '工程资料库', route: '/engineering', status: 'available', description: '型号、规格参数、单台用料与工程文件（只读查看，维护走资料入库流程）。' },
  { name: '客户订单', route: '/orders', status: 'available', description: '客户订单快照、查询、确认、复制与导出。' },
  { name: '系统设置', route: '/settings', status: 'available', description: '动态背景、主题、数据存储、工程目录与备份恢复。' }
]

export const SHORTCUTS: ShortcutItem[] = [
  { keys: ['Ctrl', 'K'], label: '全局搜索', desc: '聚焦顶栏搜索框，搜索型号和客户订单。' },
  { keys: ['Ctrl', '/'], label: '快捷键面板', desc: '打开或关闭快捷键说明面板。' },
  { keys: ['F1'], label: '帮助中心', desc: '打开帮助中心并定位到当前页面对应的说明。' }
]

export const GLOSSARY: GlossaryItem[] = [
  { term: '型号资料', desc: '一个型号的单台用料、规格参数与图纸，统一在工程资料库按型号维护。' },
  { term: '单台用料', desc: '生产一台该型号冷却塔所需的物料明细；订单总量按台数折算。' },
  { term: '工程文件', desc: '按型号名在资料库匹配的 CAD 图纸与 Inventor 模型；同名多份会报冲突，不会随便给一份。' },
  { term: '采购方案', desc: '智能选型按塔数量计算出的采购清单草稿，可人工调整。' },
  { term: '订单快照', desc: '客户订单保存时锁定的型号、用料、计算结果和图纸清单，之后不随资料库变化。' }
]

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: '数据保存在哪里？',
    answer: '全部保存在本机 SQLite 数据库与备份目录；具体路径可在「系统设置 → 数据存储」查看。'
  },
  {
    question: '选型时为什么没有型号可选？',
    answer: '先确认该型号的单台用料已维护进工程资料库、图纸已进资料库，智能选型页即可选择；资料不齐会明确提示缺什么。'
  },
  {
    question: '恢复备份会覆盖当前数据吗？',
    answer: '安排恢复后不会立即改动当前数据，重启时才会恢复，且恢复前会自动再备份一份当前数据库。'
  },
  {
    question: '工程文件会被复制到别处吗？',
    answer: '不会。工程资料库只登记原始路径并检查文件是否存在，不复制、不移动原始文件。'
  }
]

export const CHANGELOG: ChangelogItem[] = [
  {
    version: '4.1.0',
    date: '2026-12-25',
    title: '工程资料库自动写回 Skill',
    items: [
      '冷却塔资料库页面保存后自动写回 Skill 的 data/towers.json 并同步生成 templates/data/towers-data.js',
      '写前结构校验、文件哈希外部修改保护、写前备份、双文件失败回滚与页面同步状态提示',
      '旧客户端与浏览器环境保留本机编辑和导出 JSON 兜底'
    ]
  },
  {
    version: '4.0.0',
    date: '2026-12-23',
    title: 'LCTERA 界面升级',
    items: ['全局动态科技背景与深色玻璃卡片', '保留智能选型、工程资料库、客户订单、系统设置四个模块']
  }
]

export const ROADMAP_ITEMS: RoadmapItem[] = []

export function getHelpTopic(key: string | null | undefined): HelpTopic | null {
  if (!key) return null
  return HELP_TOPICS.find((topic) => topic.key === key) ?? null
}

/** 当前路径对应的帮助主题 key */
export function helpKeyForPath(pathname: string): string {
  if (pathname === '/' || pathname === '/selector') return 'selector'
  if (pathname === '/library') return 'library'
  if (pathname === '/scheme') return 'scheme'
  if (pathname === '/engineering') return 'engineering'
  if (pathname === '/orders') return 'orders'
  if (pathname === '/settings') return 'settings'
  if (pathname === '/help') return 'help'
  return 'selector'
}