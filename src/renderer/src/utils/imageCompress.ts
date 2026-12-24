// 把本地上传或在线下载的图片压成适合存 localStorage 的 JPEG data URL（最长边 ≤ 2560px）。

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片解码失败'))
    img.src = src
  })
}

export async function compressImageDataUrl(raw: string, maxSide = 2560, quality = 0.84): Promise<string> {
  const img = await loadImage(raw)
  const width = img.naturalWidth || img.width
  const height = img.naturalHeight || img.height
  if (!width || !height) return raw
  const scale = Math.min(1, maxSide / Math.max(width, height))
  const targetW = Math.max(1, Math.round(width * scale))
  const targetH = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = targetW
  canvas.height = targetH
  const ctx = canvas.getContext('2d')
  if (!ctx) return raw
  ctx.drawImage(img, 0, 0, targetW, targetH)
  const compressed = canvas.toDataURL('image/jpeg', quality)
  return compressed.length < raw.length ? compressed : raw
}

export async function compressImageFile(file: File): Promise<string> {
  return compressImageDataUrl(await readFileAsDataUrl(file))
}