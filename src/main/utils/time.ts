/** 本地时间戳统一写法：备份文件名和迁移前备份都靠它，避免三处各写一遍、格式还走样 */
export function pad2(value: number): string {
  return `${value}`.padStart(2, '0')
}

/** `YYYYMMDD-HHMMSS`，按本机时区，和备份目录里已有文件名同一套口径 */
export function stampOf(date: Date): string {
  const day = `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}`
  const time = `${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`
  return `${day}-${time}`
}
