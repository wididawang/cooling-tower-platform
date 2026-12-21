import { createRequire } from 'node:module'

const nodeRequire = createRequire(import.meta.url)
const { DatabaseSync } = nodeRequire('node:sqlite') as typeof import('node:sqlite')

type NodeDatabase = InstanceType<typeof DatabaseSync>

/**
 * 测试用 better-sqlite3 替身：只读打开真实 SQLite 文件，支持本项目用到的
 * pragma('integrity_check', { simple: true })、prepare(...).get()/close()。
 */
export class FakeDatabase {
  /** 测试可切换 integrity_check 结果，模拟备份文件损坏 */
  static integrityResult = 'ok'
  private readonly db: NodeDatabase

  constructor(file: string, options?: { readonly?: boolean; readOnly?: boolean }) {
    const readOnly = Boolean(options?.readonly ?? options?.readOnly)
    this.db = readOnly ? new DatabaseSync(file, { readOnly: true }) : new DatabaseSync(file)
  }

  pragma(text: string, options?: { simple?: boolean }): unknown {
    if (text.trim().toLowerCase() === 'integrity_check') {
      return options?.simple ? FakeDatabase.integrityResult : [{ integrity_check: FakeDatabase.integrityResult }]
    }
    const rows = this.db.prepare(`PRAGMA ${text}`).all() as Record<string, unknown>[]
    if (options?.simple) {
      const first = rows[0]
      return first ? Object.values(first)[0] : undefined
    }
    return rows
  }

  prepare(sql: string): { get: (...params: unknown[]) => unknown; all: (...params: unknown[]) => unknown[] } {
    const statement = this.db.prepare(sql)
    return {
      get: (...params: unknown[]) => statement.get(...(params as never[])),
      all: (...params: unknown[]) => statement.all(...(params as never[])) as unknown[]
    }
  }

  close(): void {
    this.db.close()
  }

  exec(sql: string): void {
    this.db.exec(sql)
  }
}