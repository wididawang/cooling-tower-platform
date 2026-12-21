import { randomUUID } from 'crypto'
import { open, rename, rm } from 'fs/promises'
import path from 'path'

export interface AtomicWorkbook {
  xlsx: {
    writeFile(filePath: string): Promise<void>
  }
}

function uniqueTempPath(targetPath: string): string {
  const dir = path.dirname(targetPath)
  const base = path.basename(targetPath)
  return path.join(dir, `.${base}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`)
}

/**
 * 原子写盘：在目标同目录生成唯一临时文件，由调用方写入后打开并 fsync，最后 rename 到目标。
 * 任一步失败都会删除临时文件并保留目标位置原有内容；同目录保证 rename 不跨卷。
 */
export async function writeFileAtomic(
  targetPath: string,
  writer: (tempPath: string) => Promise<void>
): Promise<void> {
  const target = path.resolve(targetPath)
  const temp = uniqueTempPath(target)
  try {
    await writer(temp)
    const handle = await open(temp, 'r+')
    try {
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

function writeFailureMessage(error: unknown, targetPath: string): string {
  const code = (error as NodeJS.ErrnoException | null)?.code
  const message = error instanceof Error ? error.message : String(error)
  if (code === 'ENOSPC' || /ENOSPC|no space left/i.test(message)) {
    return `磁盘空间不足，无法写入导出文件：${targetPath}`
  }
  if (code === 'EBUSY' || /EBUSY|resource busy|locked/i.test(message)) {
    return `目标文件被其他程序占用（可能正在被 Excel 打开），请关闭后重试：${targetPath}`
  }
  if (code === 'EACCES' || code === 'EPERM' || /EACCES|EPERM|permission denied/i.test(message)) {
    return `没有写入权限（或目标文件被占用），请检查权限后重试：${targetPath}`
  }
  if (code === 'EROFS') {
    return `目标位置只读，无法写入：${targetPath}`
  }
  return `写入导出文件失败：${message}`
}

/** 工作簿原子写盘：只把 workbook.xlsx.writeFile 写到临时路径，再走 writeFileAtomic；失败不吞错 */
export async function writeWorkbookAtomic(workbook: AtomicWorkbook, targetPath: string): Promise<void> {
  try {
    await writeFileAtomic(targetPath, async (tempPath) => {
      await workbook.xlsx.writeFile(tempPath)
    })
  } catch (error) {
    throw new Error(writeFailureMessage(error, targetPath))
  }
}