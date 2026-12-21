import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import path from 'path'
import { getTempDir } from '@main/utils/paths'
import { ocrImage } from '@features/purchase/main/purchaseOcr'
import { renderPdfPages } from '@features/purchase/main/pdfRender'
import { compactOcrText, findModels, findQtys, normalizeText } from './fieldExtractor'
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.bmp'])
const IMAGE_MIN_AREA = 160000
/**
 * 扫描合同动辄五六页：型号常在首页、台数常在后几页，只读最大的 2 张很容易漏。
 * 改成按 PDF 里出现顺序最多读 6 页，并且认全型号+台数就提前收手。
 */
const OCR_MAX_IMAGES = 6
/** 每页还要试两档放大，页数一多会明显变慢；给个总预算，超了就拿已读到的结果 */
const OCR_BUDGET_MS = 45000
/** Windows OCR 对放大倍数很敏感（1.5 倍反而会读错），两档交替试，命中型号就收 */
const OCR_SCALES = [2, 1.25]
interface PdfImage {
  data: Buffer
  width: number
  height: number
}

function extractPdfImages(buffer: Buffer): PdfImage[] {
  const raw = buffer.toString('latin1')
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g
  const images: PdfImage[] = []
  let match: RegExpExecArray | null
  while ((match = streamRe.exec(raw)) !== null) {
    const dict = raw.slice(Math.max(0, match.index - 800), match.index)
    if (!/\/Subtype\s*\/Image/.test(dict) || !/\/DCTDecode/.test(dict)) continue
    const width = Number((/\/Width\s+(\d+)/.exec(dict) ?? [])[1] ?? 0)
    const height = Number((/\/Height\s+(\d+)/.exec(dict) ?? [])[1] ?? 0)
    if (width * height < IMAGE_MIN_AREA) continue
    images.push({ data: Buffer.from(match[1] ?? '', 'latin1'), width, height })
  }
  // 保持 PDF 里的出现顺序（近似页序），不再按像素面积排序：大图不一定有正文
  return images
}
/** 待 OCR 的图统一落成文件：图片直接用自己的路径，PDF 优先抽内嵌图，抽不到就把页面渲染出来 */
export async function collectOcrInputs(file: string, ext: string): Promise<{ files: string[]; dir: string | null } | null> {
  if (IMAGE_EXT.has(ext)) return { files: [file], dir: null }
  if (ext !== '.pdf') return null
  const images = extractPdfImages(await readFile(file)).slice(0, OCR_MAX_IMAGES)
  const dir = await mkdtemp(path.join(getTempDir(), 'cooling-ocr-'))
  try {
    if (images.length === 0) {
      const rendered = await renderPdfPages(file, dir)
      if (rendered.length > 0) return { files: rendered, dir }
      await rm(dir, { recursive: true, force: true })
      return null
    }
    const files: string[] = []
    for (let index = 0; index < images.length; index++) {
      const target = path.join(dir, `p${index}.jpg`)
      const image = images[index]
      if (!image) continue
      await writeFile(target, image.data)
      files.push(target)
    }
    if (files.length === 0) {
      await rm(dir, { recursive: true, force: true })
      return null
    }
    return { files, dir }
  } catch {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    return null
  }
}

/**
 * 逐页 OCR：每页先 2× 再 1.25×，取分高的那版；
 * 每读完一页就把累计文本重新跑一遍型号/台数，两样都够稳就提前停，后面的页不读了。
 */
export async function readByOcr(
  files: string[],
  known: string[]
): Promise<{ text: string; pages: number; truncated: boolean } | null> {
  const startedAt = Date.now()
  const parts: string[] = []
  let pages = 0
  let truncated = false
  const limited = files.length > OCR_MAX_IMAGES
  for (const file of files.slice(0, OCR_MAX_IMAGES)) {
    // 已经读到东西、又超了总预算：不再往下读，但把已经读到的交出去
    if (parts.length > 0 && Date.now() - startedAt > OCR_BUDGET_MS) {
      truncated = true
      break
    }
    let pageText = ''
    let pageScore = -1
    for (const scale of OCR_SCALES) {
      const result = await ocrImage(file, scale)
      const candidate = result?.text ?? ''
      if (!candidate.trim()) continue
      const normalized = compactOcrText(normalizeText(candidate))
      const score = (findModels(normalized, known)[0]?.score ?? 0) + (findQtys(normalized)[0]?.score ?? 0)
      if (score > pageScore) {
        pageScore = score
        pageText = candidate
      }
      // 这一页型号和台数都认准了，不用再换放大倍数重读
      if ((findModels(normalized, known)[0]?.score ?? 0) >= 60 && findQtys(normalized).length > 0) {
        break
      }
    }
    if (pageText) {
      parts.push(pageText)
      pages += 1
    }
    if (parts.length > 0) {
      const joined = compactOcrText(normalizeText(parts.join('\n')))
      const models = findModels(joined, known)
      const qtys = findQtys(joined)
      if ((models[0]?.score ?? 0) >= 70 && qtys.length > 0) break
    }
  }
  if (parts.length === 0) return null
  // 页数超过上限、又没因为“已经认全”提前收手：告诉用户只读了前几页
  if (limited && pages >= OCR_MAX_IMAGES) truncated = true
  return { text: parts.join('\n'), pages, truncated }
}

