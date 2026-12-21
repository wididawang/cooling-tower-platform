import { spawn } from 'child_process'
import { mkdir, readdir, stat, writeFile } from 'fs/promises'
import path from 'path'
import { getTempDir } from '@main/utils/paths'

/**
 * 用 Windows 自带的 Windows.Data.Pdf 把 PDF 每页渲染成 PNG。
 * 有些 PDF 文字层是 CID/乱码，抽不出中文；这种文件不能只靠文本解析，必须把页面画出来再 OCR。
 * 不联网、不装第三方 PDF 库，脚本全 ASCII，避免 PowerShell 5.1 按 GBK 读中文脚本时坏掉。
 */

const RENDER_SCRIPT = [
  "param([string]$PdfPath, [string]$OutDir, [int]$MaxPages = 6, [double]$Scale = 2)",
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null',
  '$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
  "  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'",
  '})[0]',
  '$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
  "  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'",
  '})[0]',
  'function Await($WinRtTask, $ResultType) {',
  '  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)',
  '  $netTask = $asTask.Invoke($null, @($WinRtTask))',
  '  $netTask.Wait(-1) | Out-Null',
  '  $netTask.Result',
  '}',
  'function AwaitAction($WinRtAction) {',
  '  $netTask = $asTaskAction.Invoke($null, @($WinRtAction))',
  '  $netTask.Wait(-1) | Out-Null',
  '}',
  '[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Storage.StorageFolder, Windows.Storage, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Storage.FileAccessMode, Windows.Storage, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Storage.CreationCollisionOption, Windows.Storage, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType = WindowsRuntime] | Out-Null',
  'New-Item -ItemType Directory -Path $OutDir -Force | Out-Null',
  '$folder = Await ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($OutDir)) ([Windows.Storage.StorageFolder])',
  '$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($PdfPath)) ([Windows.Storage.StorageFile])',
  '$doc = Await ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])',
  '$count = [Math]::Min($doc.PageCount, $MaxPages)',
  'for ($i = 0; $i -lt $count; $i++) {',
  '  $page = $doc.GetPage($i)',
  "  $name = 'p' + $i + '.png'",
  '  $outFile = Await ($folder.CreateFileAsync($name, [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])',
  '  $stream = Await ($outFile.OpenAsync([Windows.Storage.FileAccessMode]::ReadWrite)) ([Windows.Storage.Streams.IRandomAccessStream])',
  '  $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions',
  '  $opts.DestinationWidth = [uint32]([Math]::Round($page.Size.Width * $Scale))',
  '  $opts.DestinationHeight = [uint32]([Math]::Round($page.Size.Height * $Scale))',
  '  AwaitAction ($page.RenderToStreamAsync($stream, $opts))',
  '  $stream.Dispose()',
  '  $page.Dispose()',
  '}',
  "Write-Output ('PAGES=' + $count)"
].join('\r\n')

let scriptReady: Promise<string> | null = null

function powershellExe(): string {
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

/** 脚本落到临时目录，一次进程只写一次 */
function ensureScript(): Promise<string> {
  if (!scriptReady) {
    scriptReady = (async () => {
      const dir = path.join(getTempDir(), 'cooling-ocr')
      await mkdir(dir, { recursive: true })
      const file = path.join(dir, 'render-pdf.ps1')
      await writeFile(file, RENDER_SCRIPT, 'utf8')
      return file
    })().catch((error: unknown) => {
      scriptReady = null
      throw error
    })
  }
  return scriptReady
}

/** 渲染前几页；失败返回已经画出来的页，不抛异常，让上层继续降级 */
export async function renderPdfPages(
  pdfPath: string,
  outDir: string,
  maxPages = 6,
  scale = 2
): Promise<string[]> {
  if (process.platform !== 'win32') return []
  let script: string
  try {
    script = await ensureScript()
  } catch {
    return []
  }
  await mkdir(outDir, { recursive: true })
  const ok = await new Promise<boolean>((resolve) => {
    const child = spawn(
      powershellExe(),
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        script,
        '-PdfPath',
        pdfPath,
        '-OutDir',
        outDir,
        '-MaxPages',
        String(maxPages),
        '-Scale',
        String(scale)
      ],
      { windowsHide: true }
    )
    const timer = setTimeout(() => {
      child.kill()
      resolve(false)
    }, 30000)
    child.on('error', () => {
      clearTimeout(timer)
      resolve(false)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(code === 0)
    })
  })

  const names = (await readdir(outDir).catch(() => [] as string[]))
    .filter((name) => /^p\d+\.png$/.test(name))
    .sort((left, right) => Number(left.replace(/\D/g, '')) - Number(right.replace(/\D/g, '')))
  const files = names.map((name) => path.join(outDir, name))
  for (const file of files) {
    const info = await stat(file).catch(() => null)
    if (!info || info.size === 0) return files.filter((item) => item !== file)
  }
  if (!ok && files.length === 0) return []
  return files
}
