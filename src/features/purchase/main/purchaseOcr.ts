import { spawn } from 'child_process'
import { mkdir, readFile, rm, writeFile } from 'fs/promises'
import path from 'path'
import { getTempDir } from '@main/utils/paths'

/**
 * 调 Windows 自带 OCR（Windows.Media.Ocr）读扫描件/照片。
 * 走 powershell.exe + WinRT：不联网、不装第三方 OCR、不带模型文件。
 * 脚本内容全 ASCII（PS 5.1 按 GBK 读无 BOM 的 .ps1，中文会乱码并破坏语法）。
 * 先放大再 OCR：2000px 宽的扫描件容易把 5 认成「巧」，放大到 4000px 宽后才读得准。
 */
const OCR_SCRIPT = [
  "param([string]$Path, [string]$Out, [double]$Scale = 2)",
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Drawing',
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null',
  '$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {',
  "  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'",
  '})[0]',
  'function Await($WinRtTask, $ResultType) {',
  '  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)',
  '  $netTask = $asTask.Invoke($null, @($WinRtTask))',
  '  $netTask.Wait(-1) | Out-Null',
  '  $netTask.Result',
  '}',
  '[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime] | Out-Null',
  '$img = [System.Drawing.Image]::FromFile($Path)',
  '$target = $null',
  'try {',
  '  if ($Scale -ne 1 -and $img.Width -lt 4000) {',
  '    $w = [int]([Math]::Round($img.Width * $Scale))',
  '    $h = [int]([Math]::Round($img.Height * $Scale))',
  '    $bmp = New-Object System.Drawing.Bitmap($w, $h)',
  '    $g = [System.Drawing.Graphics]::FromImage($bmp)',
  '    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic',
  '    $dest = New-Object System.Drawing.Rectangle(0, 0, $w, $h)',
  '    $srcRect = New-Object System.Drawing.Rectangle(0, 0, $img.Width, $img.Height)',
  '    $g.DrawImage($img, $dest, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)',
  '    $g.Dispose()',
  "    $target = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), [System.Guid]::NewGuid().ToString() + '.png')",
  '    $bmp.Save($target, [System.Drawing.Imaging.ImageFormat]::Png)',
  '    $bmp.Dispose()',
  '  }',
  '} finally {',
  '  $img.Dispose()',
  '}',
  '$ocrPath = $Path',
  'if ($target -ne $null) { $ocrPath = $target }',
  '$langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages',
  '$engine = $null',
  "$zh = $langs | Where-Object { $_.LanguageTag -like 'zh-Hans*' } | Select-Object -First 1",
  'if ($zh -ne $null) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($zh) }',
  'if ($engine -eq $null) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }',
  "if ($engine -eq $null) { throw 'no OCR language pack available' }",
  '$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ocrPath)) ([Windows.Storage.StorageFile])',
  '$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
  '$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
  '$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
  '$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])',
  '$text = ($result.Lines | ForEach-Object { $_.Text }) -join ([string]([char]13) + [string]([char]10))',
  '[System.IO.File]::WriteAllText($Out, $text, (New-Object System.Text.UTF8Encoding($false)))',
  'if ($target -ne $null) { Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue }',
  "Write-Output ('LANG=' + $engine.RecognizerLanguage.LanguageTag)"
].join('\r\n')

let scriptReady: Promise<string> | null = null

/** Windows PowerShell 5.1 才有 WinRT 投影；PATH 里不一定有 powershell.exe，直接走绝对路径 */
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
      const file = path.join(dir, 'ocr.ps1')
      await writeFile(file, OCR_SCRIPT, 'utf8')
      return file
    })().catch((error: unknown) => {
      scriptReady = null
      throw error
    })
  }
  return scriptReady
}

export interface OcrResult {
  text: string
  lang: string
}

/** 单张图 OCR。失败/超时返回 null，不抛异常，让上层降级为人工填 */
export async function ocrImage(file: string, scale: number, timeoutMs = 20000): Promise<OcrResult | null> {
  if (process.platform !== 'win32') return null
  let script: string
  try {
    script = await ensureScript()
  } catch {
    return null
  }
  const out = path.join(getTempDir(), 'cooling-ocr', `out-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`)

  const ok = await new Promise<boolean>((resolve) => {
    const child = spawn(
      powershellExe(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Path', file, '-Out', out, '-Scale', String(scale)],
      { windowsHide: true }
    )
    const timer = setTimeout(() => {
      child.kill()
      resolve(false)
    }, timeoutMs)
    child.on('error', () => {
      clearTimeout(timer)
      resolve(false)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(code === 0)
    })
  })
  if (!ok) {
    await rm(out, { force: true }).catch(() => undefined)
    return null
  }

  try {
    const text = await readFile(out, 'utf8')
    await rm(out, { force: true }).catch(() => undefined)
    return { text: text.trim(), lang: 'zh-Hans' }
  } catch {
    return null
  }
}
