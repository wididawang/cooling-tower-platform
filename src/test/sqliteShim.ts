/**
 * 测试用的 better-sqlite3 最小替身。
 *
 * 为什么需要它：仓库里的 better-sqlite3 是按 Electron ABI 编译的，纯 Node（vitest）
 * 直接加载会报 ERR_DLOPEN_FAILED。Node 22 自带 node:sqlite，这里只把仓库实际用到的
 * 那几个方法包一层，接口尽量贴近 better-sqlite3，业务代码不用改。
 *
 * 不实现 .pluck() / .raw() / .backup()：仓库当前没有用到，真用到时再加。
 */
import { createRequire } from 'node:module'

// 不能在文件顶部直接 import 'node:sqlite'：Vite 的内置模块列表里还没有 sqlite，
// 会把它当普通文件去解析然后报 "Failed to load url sqlite"。用 createRequire 在
// 运行时向 Node 要，绕开 Vite 的静态解析；类型仍从 node:sqlite 的声明文件来。
const nodeRequire = createRequire(import.meta.url)
const { DatabaseSync } = nodeRequire('node:sqlite') as typeof import('node:sqlite')
type NodeDatabase = InstanceType<typeof DatabaseSync>
type NodeStatement = ReturnType<NodeDatabase['prepare']>

type Params = unknown[]

function normalize(params: Params): Params {
  // better-sqlite3 允许把 undefined 当参数（等价于 NULL），node:sqlite 会直接拒绝
  if (params.length === 1 && typeof params[0] === 'object' && params[0] !== null && !Array.isArray(params[0])) {
    const source = params[0] as Record<string, unknown>
    const target: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(source)) target[key] = value === undefined ? null : value
    return [target]
  }
  return params.map((value) => (value === undefined ? null : value))
}

/** 包一层 prepared statement，只暴露 run/get/all */
export class ShimStatement {
  constructor(private readonly statement: NodeStatement) {}

  run(...params: Params): { changes: number; lastInsertRowid: number | bigint } {
    const result = this.statement.run(...(normalize(params) as never[]))
    return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid }
  }

  get(...params: Params): Record<string, unknown> | undefined {
    return this.statement.get(...(normalize(params) as never[])) as Record<string, unknown> | undefined
  }

  all(...params: Params): Record<string, unknown>[] {
    return this.statement.all(...(normalize(params) as never[])) as Record<string, unknown>[]
  }
}

/** 包一层 DatabaseSync，模拟 better-sqlite3 的 Database */
export class ShimDb {
  readonly name: string
  private readonly db: NodeDatabase
  private depth = 0
  private savepointSeq = 0

  constructor(file: string) {
    this.name = file
    this.db = new DatabaseSync(file)
  }

  prepare(sql: string): ShimStatement {
    return new ShimStatement(this.db.prepare(sql))
  }

  exec(sql: string): void {
    this.db.exec(sql)
  }

  /** PRAGMA 分两种：赋值语句直接执行；查询语句返回行（和 better-sqlite3 一样） */
  pragma(text: string): unknown {
    const sql = /^PRAGMA/i.test(text.trim()) ? text.trim() : `PRAGMA ${text.trim()}`
    if (/^PRAGMA\s+\w+\s*=/i.test(sql)) {
      this.db.exec(sql)
      return undefined
    }
    try {
      return this.db.prepare(sql).all()
    } catch {
      this.db.exec(sql)
      return undefined
    }
  }

  /** 支持嵌套：外层 BEGIN/COMMIT，内层 SAVEPOINT/RELEASE；出错按层级回滚；透传参数（与 better-sqlite3 一致） */
  transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return (...args: A) => {
      const depth = this.depth
      const savepoint = `sp_${this.savepointSeq++}`
      if (depth === 0) this.db.exec('BEGIN')
      else this.db.exec(`SAVEPOINT ${savepoint}`)
      this.depth = depth + 1
      try {
        const result = fn(...args)
        this.depth = depth
        if (depth === 0) this.db.exec('COMMIT')
        else this.db.exec(`RELEASE ${savepoint}`)
        return result
      } catch (error) {
        this.depth = depth
        try {
          if (depth === 0) this.db.exec('ROLLBACK')
          else {
            this.db.exec(`ROLLBACK TO ${savepoint}`)
            this.db.exec(`RELEASE ${savepoint}`)
          }
        } catch {
          /* 回滚失败保留原始错误 */
        }
        throw error
      }
    }
  }

  close(): void {
    this.db.close()
  }
}
