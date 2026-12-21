import path from 'path'

/**
 * 冒烟脚本专用：只有以 KELDE_SMOKE=1 构建的冒烟产物里 __KELDE_SMOKE__ 才为 true，
 * 此时设置了 KELDE_SMOKE_EXPORT_DIR 就不弹保存框、直接写到该目录。
 * 生产包（未开 KELDE_SMOKE 构建）里该常量恒为 false，即使环境里有 KELDE_SMOKE_EXPORT_DIR 也返回 null，照常走保存对话框。
 */
export function smokeExportPath(defaultPath: string | undefined): string | null {
  if (typeof __KELDE_SMOKE__ === 'undefined' || !__KELDE_SMOKE__) return null
  const dir = process.env.KELDE_SMOKE_EXPORT_DIR
  if (!dir) return null
  const name = path.basename(defaultPath || 'export.xlsx').replace(/[\\/:*?"<>|]/g, '_')
  return path.join(dir, name)
}