import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import path from 'path'
import type { BrowserWindow } from 'electron'
import { logger } from '@main/utils/logger'

export interface CaptureStep {
  name: string
  hash: string
  width: number
  height: number
  waitMs?: number
  js?: string
}

export interface CapturePlan {
  outDir: string
  steps: CaptureStep[]
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 冒烟构建专用：真实运行当前应用，按计划切路由、改窗口大小并抓取页面画面。
 * 仅由主入口在 __KELDE_SMOKE__ 为 true 时动态加载，正式构建不包含本模块。
 */
export async function captureScreens(window: BrowserWindow, planFile: string): Promise<void> {
  const plan = JSON.parse(readFileSync(planFile, 'utf8')) as CapturePlan
  mkdirSync(plan.outDir, { recursive: true })
  if (window.webContents.isLoading()) {
    await new Promise<void>((resolve) => window.webContents.once('did-finish-load', () => resolve()))
  }
  await sleep(1800)
  for (const step of plan.steps) {
    if (window.isDestroyed()) break
    window.unmaximize()
    window.setContentSize(Math.round(step.width), Math.round(step.height))
    await window.webContents.executeJavaScript(`location.hash = ${JSON.stringify(step.hash)}; true`)
    await sleep(step.waitMs ?? 1200)
    if (step.js) {
      const result: unknown = await window.webContents.executeJavaScript(step.js)
      if (result !== undefined && result !== null && result !== true) logger.info(`截图步骤 ${step.name} 返回 ${JSON.stringify(result)}`)
      await sleep(1100)
    }
    const image = await window.webContents.capturePage()
    const size = image.getSize()
    const file = path.join(plan.outDir, `${step.name}.png`)
    writeFileSync(file, image.toPNG())
    logger.info(`验收截图 ${step.name}: ${size.width}x${size.height}`)
  }
}