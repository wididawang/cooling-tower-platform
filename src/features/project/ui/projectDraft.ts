/** 项目台账：从合同识别结果生成默认编号/名称的纯函数，方便单独测试 */

/** 项目编号里的日期用本地日期，避免晚上跨时区差一天 */
export function projectDateText(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** 项目编号只允许中文/字母/数字/短横线；塔型里的 / 空格等统一压成短横线 */
export function projectCodePart(value: string): string {
  const cleaned = value
    .replace(/[\s\u3000]+/g, '-')
    .replace(/[\\/:*?"<>|、，,。.]+/g, '-')
    .replace(/[^A-Za-z0-9\u4e00-\u9fa5-]/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || '冷却塔'
}

/** 默认编号：塔型-项目创建日期；重名时加 -2/-3 */
export function nextProjectCode(towerType: string, dateText: string, existingCodes: string[]): string {
  const stem = `${projectCodePart(towerType)}-${dateText}`.slice(0, 40)
  const exists = new Set(existingCodes.map((code) => code.toLowerCase()))
  if (!exists.has(stem.toLowerCase())) return stem
  for (let index = 2; index < 100; index += 1) {
    const suffix = `-${index}`
    const candidate = `${stem.slice(0, Math.max(1, 40 - suffix.length))}${suffix}`
    if (!exists.has(candidate.toLowerCase())) return candidate
  }
  return `${stem.slice(0, 34)}-${Date.now().toString().slice(-5)}`
}

export function projectNameText(customer: string, towerType: string, dateText: string): string {
  return [customer.trim(), towerType.trim() || '冷却塔', dateText].filter(Boolean).join(' ').slice(0, 80)
}
