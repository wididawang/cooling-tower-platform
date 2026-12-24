const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const ROOT = 'D:\\_ai_temp\\kelde-931'
const PROJ = 'G:\\lc\\AI产出\\冷却塔技术平台\\cooling-platform'
const Database = require(path.join(PROJ, 'node_modules', 'better-sqlite3'))
const work = path.join(ROOT, 'test-work', 'sidecar')
fs.rmSync(work, { recursive: true, force: true })
fs.mkdirSync(work, { recursive: true })
const src = path.join(work, 'app.db')
fs.copyFileSync(path.join(ROOT, 'baseline', 'prod-v41-snapshot.db'), src)

function listFiles(dir) {
  return fs.readdirSync(dir).sort().map((n) => ({ name: n, size: fs.statSync(path.join(dir, n)).size }))
}
function sha256(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
}

async function run() {
  const result = {
    note: '在 D:\\_ai_temp\\kelde-931\\test-work\\sidecar 用真实 better-sqlite3 + 与 migrate.ts validateMigrationBackup 相同的 readonly 打开方式复现迁移前备份 sidecar；仅操作隔离副本，未操作生产备份'
  }
  const db = new Database(src)
  try {
    result.sourceJournalMode = db.pragma('journal_mode', { simple: true })
    result.before = listFiles(work)
    const tmp = path.join(work, 'pre-migrate-v41-test.db.tmp')
    await db.backup(tmp)
    result.step1_afterBackupBeforeValidate = listFiles(work)

    // 与 src/main/db/migrate.ts validateMigrationBackup 相同：new Database(file, { readonly: true, fileMustExist: true })
    const probe = new Database(tmp, { readonly: true, fileMustExist: true })
    const integrity = probe.pragma('integrity_check', { simple: true })
    const versionRow = probe.prepare('SELECT MAX(version) AS v FROM schema_migrations').get()
    probe.close()
    result.validate = { integrity, maxVersion: versionRow ? versionRow.v : null }
    result.step2_afterValidateProbeClosed = listFiles(work)

    const final = path.join(work, 'pre-migrate-v41-test.db')
    const tmpSha = sha256(tmp)
    fs.renameSync(tmp, final)
    result.step3_afterRenameTmpToFinal = listFiles(work)
    result.finalSha256 = sha256(final)
    result.finalMatchesTmpBeforeRename = result.finalSha256 === tmpSha

    // 模拟审核修复：rename 后清理 tmp 对应的 sidecar
    const cleaned = []
    for (const suffix of ['-wal', '-shm']) {
      const p = tmp + suffix
      if (fs.existsSync(p)) { fs.rmSync(p, { force: true }); cleaned.push(path.basename(p)) }
    }
    result.step4_afterMinimalCleanupFix = listFiles(work)
    result.cleanedSidecars = cleaned

    // 失败回滚场景：备份 + 校验过程产生 tmp sidecars，随后校验判定失败/放弃；现有 catch 只 rm(tmp)
    const tmp2 = path.join(work, 'pre-migrate-v41-fail.db.tmp')
    await db.backup(tmp2)
    const probe2 = new Database(tmp2, { readonly: true, fileMustExist: true })
    const integrity2 = probe2.pragma('integrity_check', { simple: true })
    probe2.close()
    result.failStep1_afterValidate = { integrity: integrity2, files: listFiles(work) }
    fs.rmSync(tmp2, { force: true }) // 模拟现有 backupBeforeMigrate catch 中仅 rm(tmp)
    result.failStep2_afterRmTmpOnly_existingBehavior = listFiles(work)
    // 模拟修复：失败 catch 同时清理 sidecars
    for (const suffix of ['-wal', '-shm']) {
      const p = tmp2 + suffix
      if (fs.existsSync(p)) fs.rmSync(p, { force: true })
    }
    result.failStep3_afterFullCleanupFix = listFiles(work)
  } finally {
    db.close()
  }
  fs.writeFileSync(path.join(ROOT, 'evidence', 'stage931-sidecar-test.json'), JSON.stringify(result, null, 2), 'utf8')
  console.log(JSON.stringify(result, null, 2))
}

run().catch((e) => { console.error(e); process.exit(1) })