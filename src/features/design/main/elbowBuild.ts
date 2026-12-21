import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DesignBuildResult, DesignElbowInput } from '@features/design/types'
import { AppError } from '@main/utils/result'
import { logger } from '@main/utils/logger'

/** 建模内核与它依赖的 pywin32 都放在固定位置，跟平台源码分开管理 */
const CORE_SCRIPT = 'G:\\lc\\AI产出\\冷却塔配管\\承插弯头建模器\\elbow_core.py'
const DEPS_DIR = 'G:\\lc\\AI产出\\_deps'
const DEPS_BIN = join(DEPS_DIR, 'pywin32_system32')
const OUT_DIR = 'G:\\lc\\AI产出\\冷却塔配管\\输出'
const RUNTIME_ROOT = join(process.env.LOCALAPPDATA ?? '', 'DoubaoWork', 'User Data', 'sandbox_runtime', 'bases')

function buildEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PYTHONPATH: [DEPS_DIR, join(DEPS_DIR, 'win32'), join(DEPS_DIR, 'win32', 'lib'), DEPS_BIN].join(';'),
    PATH: `${DEPS_BIN};${process.env.PATH ?? ''}`,
    PYTHONIOENCODING: 'utf-8'
  }
}

/** 找一个真能 import win32com 的 python：环境变量 -> 沙箱运行时 -> 系统 3.15 -> PATH 里的 python */
function pythonCandidates(): string[] {
  const list: string[] = []
  if (process.env.ELBOW_PY) list.push(process.env.ELBOW_PY)
  if (existsSync(RUNTIME_ROOT)) {
    for (const base of readdirSync(RUNTIME_ROOT)) {
      const exe = join(RUNTIME_ROOT, base, 'python', 'python.exe')
      if (existsSync(exe)) list.push(exe)
    }
  }
  list.push(join(process.env.LOCALAPPDATA ?? '', 'Python', 'pythoncore-3.15-64', 'python.exe'))
  list.push('python')
  return list
}

let cachedPython: string | null | undefined

function resolvePython(): string {
  if (cachedPython !== undefined) {
    if (cachedPython === null) throw new AppError('没找到带 pywin32 的 Python，建模内核跑不起来')
    return cachedPython
  }
  for (const exe of pythonCandidates()) {
    try {
      execFileSync(exe, ['-c', 'import win32com.client'], { env: buildEnv(), timeout: 15000, stdio: 'pipe' })
      logger.info(`设计工作台：建模用 Python = ${exe}`)
      cachedPython = exe
      return exe
    } catch {
      // 换下一个候选
    }
  }
  cachedPython = null
  throw new AppError('没找到带 pywin32 的 Python，建模内核跑不起来')
}

function stamp(): string {
  const now = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}`
}

/** 在 .ipt 旁边留一份参数快照，方便回溯这个件是按哪些数做的 */
function writeParamSidecar(outPath: string, input: DesignElbowInput): void {
  try {
    const sidecar = outPath.replace(/\.ipt$/i, '.params.json')
    const payload = {
      file: outPath,
      builtAt: new Date().toISOString(),
      unit: 'mm',
      params: {
        od: input.od,
        wall: input.wall,
        rb: input.rb,
        leg: input.leg,
        sockD: input.sockD,
        sockDepth: input.sockDepth
      },
      note: '由设计工作台「开始建模」生成；改参数重跑会覆盖本文件'
    }
    writeFileSync(sidecar, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  } catch (error) {
    logger.warn(`参数快照没写成：${error instanceof Error ? error.message : String(error)}`)
  }
}

export function buildElbow(input: DesignElbowInput): Promise<DesignBuildResult> {
  if (!existsSync(CORE_SCRIPT)) throw new AppError('找不到建模内核 elbow_core.py，路径可能被移动了')
  const python = resolvePython()
  const outPath = input.outPath?.trim() || join(OUT_DIR, `承插弯头_${stamp()}.ipt`)
  const args = [
    CORE_SCRIPT,
    input.od.toFixed(2),
    input.wall.toFixed(2),
    input.rb.toFixed(2),
    input.leg.toFixed(2),
    input.sockD.toFixed(2),
    input.sockDepth.toFixed(2),
    outPath
  ]
  logger.info(`设计工作台：开始建模 ${args.slice(1).join(' ')}`)

  return new Promise((resolve, reject) => {
    const child = spawn(python, args, { env: buildEnv(), windowsHide: true })
    const lines: string[] = []
    const collect = (chunk: Buffer): void => {
      for (const raw of chunk.toString('utf8').split(/\r?\n/)) {
        const line = raw.trim()
        if (line) lines.push(line)
      }
    }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    const timer = setTimeout(() => {
      child.kill()
      reject(new AppError('建模超过 5 分钟没跑完，已中止（Inventor 可能卡住了）'))
    }, 5 * 60 * 1000)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new AppError(`起不了建模进程：${error.message}`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) {
        writeParamSidecar(outPath, input)
        resolve({ outPath, lines })
        return
      }
      const last = lines[lines.length - 1] ?? `退出码 ${code}`
      reject(new AppError(`建模失败：${last}`))
    })
  })
}
