import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_TOWER_LIBRARY_DIR,
  normalizeCadFileName,
  pickTowerLibraryDir,
  resolveExistingSkillFile,
  resolveSkillAssetRequest,
  resolveSkillCadFile,
  towerLibraryDirCandidates
} from './skillProtocol'

const BASE = 'lctera-skill://tower-library'

describe('Skill 只读协议地址校验', () => {
  it('允许 templates 根目录下的页面、脚本与 vendor 资源', () => {
    const entry = resolveSkillAssetRequest(`${BASE}/templates/tower-library.html`)
    expect(entry).toMatchObject({ ok: true, relativePath: 'templates/tower-library.html', mime: 'text/html; charset=utf-8' })

    const importer = resolveSkillAssetRequest(`${BASE}/templates/excel-import.js`)
    expect(importer).toMatchObject({ ok: true, relativePath: 'templates/excel-import.js', mime: 'text/javascript; charset=utf-8' })

    const vendor = resolveSkillAssetRequest(`${BASE}/templates/vendor/xlsx.full.min.js`)
    expect(vendor).toMatchObject({ ok: true, relativePath: 'templates/vendor/xlsx.full.min.js' })
  })

  it('允许 templates/data 内嵌脚本与 templates/cad 图纸，其它扩展名一律拒绝', () => {
    expect(resolveSkillAssetRequest(`${BASE}/templates/data/towers-data.js`)).toMatchObject({
      ok: true,
      relativePath: 'templates/data/towers-data.js'
    })
    expect(resolveSkillAssetRequest(`${BASE}/templates/data/cad-drawings.js`)).toMatchObject({ ok: true })
    expect(resolveSkillAssetRequest(`${BASE}/templates/cad/kbl-100t.dwg`)).toMatchObject({ ok: true, mime: 'application/acad' })
    expect(resolveSkillAssetRequest(`${BASE}/SKILL.md`).ok).toBe(false)
  })

  it('拒绝其它协议、主机和带端口/账号的地址', () => {
    expect(resolveSkillAssetRequest('file:///G:/secret.txt').ok).toBe(false)
    expect(resolveSkillAssetRequest('https://tower-library/tower-library.html').ok).toBe(false)
    expect(resolveSkillAssetRequest('lctera-skill://other/tower-library.html').ok).toBe(false)
    expect(resolveSkillAssetRequest('lctera-skill://user:pass@tower-library/tower-library.html').ok).toBe(false)
    expect(resolveSkillAssetRequest('lctera-skill://tower-library:8080/tower-library.html').ok).toBe(false)
    expect(resolveSkillAssetRequest('not a url').ok).toBe(false)
  })

  it('拒绝各种路径穿越写法：.. / 编码 .. / 反斜杠 / 盘符 / 空字节', () => {
    const attempts = [
      `${BASE}/%2e%2e/secret.txt`,
      `${BASE}/vendor/%2e%2e/%2e%2e/secret.txt`,
      `${BASE}/../tower-library.html`,
      `${BASE}/vendor/../../secret.txt`,
      `${BASE}/..%5csecret.txt`,
      `${BASE}/%2e%2e%5csecret.txt`,
      `${BASE}/vendor%2f..%2fsecret.txt`,
      `${BASE}/C%3a/Windows/win.ini`,
      `${BASE}/tower-library.html%00.js`
    ]
    for (const url of attempts) {
      const result = resolveSkillAssetRequest(url)
      expect(result.ok, url).toBe(false)
    }
  })

  it('拒绝未登记的文件扩展名', () => {
    expect(resolveSkillAssetRequest(`${BASE}/run.exe`).ok).toBe(false)
    expect(resolveSkillAssetRequest(`${BASE}/data.json.bak`).ok).toBe(false)
  })

  it('空路径直接 404', () => {
    const empty = resolveSkillAssetRequest(`${BASE}/`)
    expect(empty.ok).toBe(false)
    expect(empty.status).toBe(404)
  })
})

describe('Skill 模板文件真实路径解析', () => {
  let root: string
  let outside: string
  let templatesDir: string

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'lctera-skill-protocol-'))
    templatesDir = path.join(root, 'templates')
    await fs.mkdir(path.join(templatesDir, 'vendor'), { recursive: true })
    await fs.writeFile(path.join(templatesDir, 'tower-library.html'), '<!doctype html><title>ok</title>', 'utf8')
    await fs.writeFile(path.join(templatesDir, 'vendor', 'xlsx.full.min.js'), '/*x*/', 'utf8')
    outside = path.join(root, 'secret.txt')
    await fs.writeFile(outside, 'top-secret', 'utf8')
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true }).catch(() => undefined)
  })

  it('能解析到目录内的文件，缺失文件返回 404', async () => {
    const inside = await resolveExistingSkillFile(templatesDir, 'tower-library.html')
    expect(inside.ok).toBe(true)

    const missing = await resolveExistingSkillFile(templatesDir, 'missing.html')
    expect(missing).toMatchObject({ ok: false, status: 404 })
  })

  it('即使绕过了 URL 校验，真实路径解析也会拦截 ../ 越界和目录本身', async () => {
    const escape = await resolveExistingSkillFile(templatesDir, '../secret.txt')
    expect(escape).toMatchObject({ ok: false, status: 403 })

    const directory = await resolveExistingSkillFile(templatesDir, 'vendor')
    expect(directory).toMatchObject({ ok: false, status: 404 })
  })

  it('符号链接指向目录外时同样被拒绝（系统不允许建符号链接则跳过）', async () => {
    const linkPath = path.join(templatesDir, 'escape.html')
    try {
      await fs.symlink(outside, linkPath)
    } catch {
      return
    }
    const escaped = await resolveExistingSkillFile(templatesDir, 'escape.html')
    expect(escaped).toMatchObject({ ok: false, status: 403 })
  })
})

describe('Skill 目录解析（主仓库优先、独立副本回退）', () => {
  it('候选按 app 路径 → 工作目录 → 构建产物相对 → resources 拼主仓库相对路径', () => {
    const candidates = towerLibraryDirCandidates({
      appPath: '/repo/cooling-platform',
      cwd: '/repo/cooling-platform',
      dirname: '/repo/cooling-platform/out/main',
      resourcesPath: '/app/resources'
    })
    expect(candidates[0]).toBe(path.resolve('/repo/cooling-platform/skills/cooling-tower-library'))
    expect(candidates).toContain(path.resolve('/app/resources/skills/cooling-tower-library'))
    // app 路径与工作目录相同只保留一份
    expect(candidates.filter((item) => item === candidates[0])).toHaveLength(1)
    // 打包后优先 asarUnpack 真实文件（CAD 要用系统程序打开，asar 虚拟路径不行）
    const packaged = towerLibraryDirCandidates({ appPath: '/app/resources/app.asar' })
    expect(packaged[0]).toBe(
      path.resolve('/app/resources/app.asar.unpacked/skills/cooling-tower-library')
    )
  })

  it('环境变量最优先；其次第一个存在的主仓库候选；都没有回退独立副本', () => {
    const candidates = ['/repo/skills/cooling-tower-library', '/other/skills/cooling-tower-library']
    expect(
      pickTowerLibraryDir({ configured: '/custom/skill', candidates, exists: () => true })
    ).toBe(path.resolve('/custom/skill'))
    expect(
      pickTowerLibraryDir({ candidates, exists: (candidate) => candidate === candidates[1] })
    ).toBe(path.resolve(candidates[1]))
    expect(pickTowerLibraryDir({ candidates, exists: () => false })).toBe(
      path.resolve(DEFAULT_TOWER_LIBRARY_DIR)
    )
    expect(pickTowerLibraryDir({ configured: '  ', candidates, exists: () => false })).toBe(
      path.resolve(DEFAULT_TOWER_LIBRARY_DIR)
    )
  })
})

describe('Skill CAD 图纸安全打开校验', () => {
  let root: string
  let skillDir: string
  let cadFile: string

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'lctera-skill-cad-'))
    skillDir = path.join(root, 'cooling-tower-library')
    const cadDir = path.join(skillDir, 'templates', 'cad')
    await fs.mkdir(cadDir, { recursive: true })
    cadFile = path.join(cadDir, 'KBL-100T-CAD钣金排版图.dwg')
    await fs.writeFile(cadFile, 'dwg', 'utf8')
    await fs.writeFile(path.join(root, 'secret.dwg'), 'secret', 'utf8')
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true }).catch(() => undefined)
  })

  it('只允许打开 templates/cad 下真实存在的 .dwg', async () => {
    expect(normalizeCadFileName('KBL-100T-CAD钣金排版图.dwg')).toBe('KBL-100T-CAD钣金排版图.dwg')
    const ok = await resolveSkillCadFile(skillDir, 'KBL-100T-CAD钣金排版图.dwg')
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.filePath.toLowerCase()).toBe(cadFile.toLowerCase())
  })

  it('拒绝路径穿越、非 .dwg、隐藏文件名和缺失文件', async () => {
    const badNames = ['../secret.dwg', '..\\secret.dwg', 'sub/a.dwg', 'C:\\secret.dwg', 'KBL-100T.txt', '.hidden.dwg', '', 'a/b.dwg']
    for (const bad of badNames) {
      expect(normalizeCadFileName(bad), bad).toBeNull()
      const res = await resolveSkillCadFile(skillDir, bad)
      expect(res.ok, bad).toBe(false)
    }
    const missing = await resolveSkillCadFile(skillDir, 'NOT-EXIST.dwg')
    expect(missing).toMatchObject({ ok: false, status: 404 })
  })
})