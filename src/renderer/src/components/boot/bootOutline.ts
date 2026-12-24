// 背景图自动生成线稿：高斯模糊 → 颜色聚类分块 → 追踪分块边界 → 平滑成连贯曲线。
// 线条按原图的色块模型走，每一条都是连续路径，不再是断断续续的短划。
// 输出坐标落在 1536×1024 逻辑画布上，与启动动画的 canvas / 图片裁切一致。

export interface ContourPath {
  pts: [number, number][]
}

export const ART_W = 1536
export const ART_H = 1024
const SAMPLE_W = 384
const SAMPLE_H = 256
const FX = ART_W / SAMPLE_W
const FY = ART_H / SAMPLE_H

/** 颜色聚类数量：少一点线条更干净，多一点细节更多 */
const CLUSTER_K = 7
const KMEANS_ITERS = 8
/** 高斯模糊次数（5×5），让色块边界平滑、少毛刺 */
const BLUR_PASSES = 2
/** 小于这个点数的轮廓当作噪点丢掉（采样画布坐标） */
const MIN_PATH_POINTS = 50
const SMOOTH_PASSES = 4
const MAX_TOTAL_POINTS = 18000
const KERNEL = [1, 4, 6, 4, 1]

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n))
}

function blurChannel(src: Float32Array): Float32Array {
  const w = SAMPLE_W
  const h = SAMPLE_H
  const tmp = new Float32Array(w * h)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0
      let weight = 0
      for (let d = -2; d <= 2; d += 1) {
        const xx = x + d
        if (xx < 0 || xx >= w) continue
        const k = KERNEL[d + 2]
        sum += src[y * w + xx] * k
        weight += k
      }
      tmp[y * w + x] = sum / weight
    }
  }
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0
      let weight = 0
      for (let d = -2; d <= 2; d += 1) {
        const yy = y + d
        if (yy < 0 || yy >= h) continue
        const k = KERNEL[d + 2]
        sum += tmp[yy * w + x] * k
        weight += k
      }
      out[y * w + x] = sum / weight
    }
  }
  return out
}

function blurRgb(
  r: Float32Array,
  g: Float32Array,
  b: Float32Array
): { r: Float32Array; g: Float32Array; b: Float32Array } {
  let cr = r
  let cg = g
  let cb = b
  for (let p = 0; p < BLUR_PASSES; p += 1) {
    cr = blurChannel(cr)
    cg = blurChannel(cg)
    cb = blurChannel(cb)
  }
  return { r: cr, g: cg, b: cb }
}

/** 颜色 k-means：最远点初始化 + Lloyd 迭代，结果稳定可复现 */
function kmeans(r: Float32Array, g: Float32Array, b: Float32Array): Uint8Array {
  const count = SAMPLE_W * SAMPLE_H
  const samples: [number, number, number][] = []
  for (let y = 0; y < SAMPLE_H; y += 3) {
    for (let x = 0; x < SAMPLE_W; x += 3) {
      const i = y * SAMPLE_W + x
      samples.push([r[i], g[i], b[i]])
    }
  }
  let darkest = samples[0]
  let darkestSum = Infinity
  for (const s of samples) {
    const sum = s[0] + s[1] + s[2]
    if (sum < darkestSum) {
      darkestSum = sum
      darkest = s
    }
  }
  const centers: [number, number, number][] = [[darkest[0], darkest[1], darkest[2]]]
  while (centers.length < CLUSTER_K) {
    let best = samples[0]
    let bestDist = -1
    for (const s of samples) {
      let minDist = Infinity
      for (const c of centers) {
        const dr = s[0] - c[0]
        const dg = s[1] - c[1]
        const db = s[2] - c[2]
        const d = dr * dr + dg * dg + db * db
        if (d < minDist) minDist = d
      }
      if (minDist > bestDist) {
        bestDist = minDist
        best = s
      }
    }
    centers.push([best[0], best[1], best[2]])
  }

  const labels = new Uint8Array(count)
  for (let iter = 0; iter < KMEANS_ITERS; iter += 1) {
    const sums = Array.from({ length: CLUSTER_K }, () => [0, 0, 0, 0])
    for (let i = 0; i < count; i += 1) {
      let best = 0
      let bestDist = Infinity
      for (let k = 0; k < CLUSTER_K; k += 1) {
        const dr = r[i] - centers[k][0]
        const dg = g[i] - centers[k][1]
        const db = b[i] - centers[k][2]
        const d = dr * dr + dg * dg + db * db
        if (d < bestDist) {
          bestDist = d
          best = k
        }
      }
      labels[i] = best
      sums[best][0] += r[i]
      sums[best][1] += g[i]
      sums[best][2] += b[i]
      sums[best][3] += 1
    }
    for (let k = 0; k < CLUSTER_K; k += 1) {
      const n = sums[k][3]
      if (n > 0) {
        centers[k] = [sums[k][0] / n, sums[k][1] / n, sums[k][2] / n]
      }
    }
  }
  return labels
}

interface RawPath {
  verts: number[]
  closed: boolean
}

/** 追踪聚类分块之间的边界网格：每条路径都是连续折线（开放或闭合） */
function traceBoundaries(labels: Uint8Array): RawPath[] {
  const vw = SAMPLE_W + 1
  const vh = SAMPLE_H + 1
  const vertexCount = vw * vh
  const adj = new Int32Array(vertexCount * 4).fill(-1)
  const deg = new Uint8Array(vertexCount)
  const edgeA: number[] = []
  const edgeB: number[] = []
  const addEdge = (a: number, b: number): void => {
    const id = edgeA.length
    edgeA.push(a)
    edgeB.push(b)
    adj[a * 4 + deg[a]] = id
    deg[a] += 1
    adj[b * 4 + deg[b]] = id
    deg[b] += 1
  }

  for (let y = 0; y < SAMPLE_H; y += 1) {
    for (let x = 0; x < SAMPLE_W; x += 1) {
      const label = labels[y * SAMPLE_W + x]
      if (x + 1 < SAMPLE_W && labels[y * SAMPLE_W + x + 1] !== label) {
        addEdge(y * vw + (x + 1), (y + 1) * vw + (x + 1))
      }
      if (y + 1 < SAMPLE_H && labels[(y + 1) * SAMPLE_W + x] !== label) {
        addEdge((y + 1) * vw + x, (y + 1) * vw + (x + 1))
      }
    }
  }

  const used = new Uint8Array(edgeA.length)
  const paths: RawPath[] = []
  const walk = (startEdge: number, startV: number): void => {
    used[startEdge] = 1
    let cur = edgeA[startEdge] === startV ? edgeB[startEdge] : edgeA[startEdge]
    const verts: number[] = [startV, cur]
    for (let guard = 0; guard < 40000; guard += 1) {
      let nextEdge = -1
      const base = cur * 4
      for (let k = 0; k < deg[cur]; k += 1) {
        const id = adj[base + k]
        if (!used[id]) {
          nextEdge = id
          break
        }
      }
      if (nextEdge < 0) break
      used[nextEdge] = 1
      cur = edgeA[nextEdge] === cur ? edgeB[nextEdge] : edgeA[nextEdge]
      verts.push(cur)
      if (cur === startV) break
    }
    const closed = cur === startV && verts.length > 2
    if (closed) verts.pop()
    paths.push({ verts, closed })
  }

  // 先走开放曲线（从端点出发），再走闭合环
  for (let v = 0; v < vertexCount; v += 1) {
    if (deg[v] !== 1) continue
    const base = v * 4
    for (let k = 0; k < deg[v]; k += 1) {
      const id = adj[base + k]
      if (!used[id]) {
        walk(id, v)
        break
      }
    }
  }
  for (let e = 0; e < edgeA.length; e += 1) {
    if (used[e]) continue
    walk(e, edgeA[e])
  }
  return paths
}

function smoothPath(pts: [number, number][], closed: boolean): [number, number][] {
  let cur = pts
  for (let pass = 0; pass < SMOOTH_PASSES; pass += 1) {
    const n = cur.length
    if (n < 4) return cur
    const out: [number, number][] = new Array(n)
    for (let i = 0; i < n; i += 1) {
      if (!closed && (i === 0 || i === n - 1)) {
        out[i] = cur[i]
        continue
      }
      const a = cur[(i - 1 + n) % n]
      const b = cur[i]
      const c = cur[(i + 1) % n]
      out[i] = [(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4]
    }
    cur = out
  }
  return cur
}

/** 从图片生成连贯线稿轮廓；图片按 cover 方式对齐到 3:2 逻辑画布。 */
export function extractContours(img: HTMLImageElement): ContourPath[] {
  const w = SAMPLE_W
  const h = SAMPLE_H
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return []
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  if (!iw || !ih) return []
  const scale = Math.max(w / iw, h / ih)
  const dw = iw * scale
  const dh = ih * scale
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh)

  const pixels = ctx.getImageData(0, 0, w, h).data
  const r = new Float32Array(w * h)
  const g = new Float32Array(w * h)
  const b = new Float32Array(w * h)
  for (let i = 0; i < w * h; i += 1) {
    const o = i * 4
    r[i] = pixels[o]
    g[i] = pixels[o + 1]
    b[i] = pixels[o + 2]
  }

  const blurred = blurRgb(r, g, b)
  const labels = kmeans(blurred.r, blurred.g, blurred.b)
  const traced = traceBoundaries(labels)
  if (!traced.length) return []

  const vw = w + 1
  const result: ContourPath[] = []
  for (const item of traced) {
    if (item.verts.length < MIN_PATH_POINTS) continue
    let pts: [number, number][] = item.verts.map((v) => [
      (v % vw) * FX,
      Math.floor(v / vw) * FY
    ])
    pts = smoothPath(pts, item.closed)
    // 抽稀一半点，保留首尾 / 闭合点，减轻每帧描边负担
    const dec: [number, number][] = []
    for (let i = 0; i < pts.length; i += 2) dec.push(pts[i])
    if (item.closed) dec.push(dec[0])
    else dec.push(pts[pts.length - 1])
    if (dec.length >= 3) result.push({ pts: dec })
  }
  if (!result.length) return []

  // 总点数仍然超标时按步长再抽稀，避免每帧描太多段
  let total = result.reduce((sum, p) => sum + p.pts.length, 0)
  if (total <= MAX_TOTAL_POINTS) return result
  const step = Math.min(4, Math.ceil(total / MAX_TOTAL_POINTS) + 1)
  const thinned: ContourPath[] = []
  for (const path of result) {
    const pts: [number, number][] = []
    for (let i = 0; i < path.pts.length; i += step) pts.push(path.pts[i])
    const last = path.pts[path.pts.length - 1]
    const prev = pts[pts.length - 1]
    if (prev[0] !== last[0] || prev[1] !== last[1]) pts.push(last)
    if (pts.length >= 2) thinned.push({ pts })
  }
  return thinned
}

/** 设置弹窗里的小预览：把轮廓画在深色画布上。 */
export function drawContourPreview(canvas: HTMLCanvasElement, paths: ContourPath[]): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)
  const bg = ctx.createLinearGradient(0, 0, 0, h)
  bg.addColorStop(0, '#0d1a14')
  bg.addColorStop(1, '#070b09')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = 'rgba(126, 240, 205, 0.9)'
  ctx.lineWidth = 2.1
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.save()
  ctx.scale(w / ART_W, h / ART_H)
  ctx.lineWidth *= ART_W / w
  ctx.beginPath()
  for (const path of paths) {
    path.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
  }
  ctx.stroke()
  ctx.restore()
}

/** 供启动动画与设置预览共用的平滑工具。 */
export function smooth01(n: number): number {
  const t = clamp01(n)
  return t * t * (3 - 2 * t)
}