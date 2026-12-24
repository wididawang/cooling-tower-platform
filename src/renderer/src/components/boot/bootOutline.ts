// 背景图自动生成线稿：灰度 → 轻模糊 → Sobel 梯度 → 非极大值抑制 → 阈值 → 8 邻域追踪。
// 输出坐标落在 1536×1024 逻辑画布上，与启动动画的 canvas / 图片裁切一致。

export interface ContourPath {
  pts: [number, number][];
}

export const ART_W = 1536;
export const ART_H = 1024;
const SAMPLE_W = 384;
const SAMPLE_H = 256;
const FX = ART_W / SAMPLE_W;
const FY = ART_H / SAMPLE_H;

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/** 从图片生成轮廓路径；图片按 cover 方式对齐到 3:2 逻辑画布。 */
export function extractContours(img: HTMLImageElement): ContourPath[] {
  const w = SAMPLE_W;
  const h = SAMPLE_H;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return [];
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);

  const pixels = ctx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const o = i * 4;
    lum[i] = 0.299 * pixels[o] + 0.587 * pixels[o + 1] + 0.114 * pixels[o + 2];
  }

  // 3×3 均值模糊，压掉细碎噪点。
  const blur = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          sum += lum[yy * w + xx];
          count += 1;
        }
      }
      blur[y * w + x] = sum / count;
    }
  }

  const mag = new Float32Array(w * h);
  const dir = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const gx =
        -blur[i - w - 1] -
        2 * blur[i - 1] -
        blur[i + w - 1] +
        blur[i - w + 1] +
        2 * blur[i + 1] +
        blur[i + w + 1];
      const gy =
        -blur[i - w - 1] -
        2 * blur[i - w] -
        blur[i - w + 1] +
        blur[i + w - 1] +
        2 * blur[i + w] +
        blur[i + w + 1];
      mag[i] = Math.hypot(gx, gy);
      const angle = Math.atan2(gy, gx);
      dir[i] = ((Math.round(angle / (Math.PI / 4)) % 4) + 4) % 4;
    }
  }

  // 取梯度靠前的一小撮像素做高阈值，低阈值放宽；先用高阈值找强边缘，再把和强边缘相连的弱边缘带回来，
  // 这样轮廓更连贯，不会只剩零散短划。
  const sorted = Array.from(mag)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
  const quantile = (ratio: number, fallback: number): number =>
    sorted[Math.floor(sorted.length * ratio)] ?? fallback;
  const high = Math.max(20, quantile(0.8, 24));
  const low = Math.max(10, Math.min(quantile(0.7, 14), high * 0.68));

  const state = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const m = mag[i];
      if (m < low) continue;
      const bin = dir[i];
      let a: number;
      let b: number;
      if (bin === 0) {
        a = mag[i - 1];
        b = mag[i + 1];
      } else if (bin === 1) {
        a = mag[i + w - 1];
        b = mag[i - w + 1];
      } else if (bin === 2) {
        a = mag[i - w];
        b = mag[i + w];
      } else {
        a = mag[i - w - 1];
        b = mag[i + w + 1];
      }
      if (m >= a && m >= b) state[i] = m >= high ? 2 : 1;
    }
  }

  // 滞后连接：从强边缘出发，把 8 邻域内相连的弱边缘一起保留。
  const queue: number[] = [];
  for (let i = 0; i < state.length; i += 1) {
    if (state[i] === 2) queue.push(i);
  }
  let head = 0;
  while (head < queue.length) {
    const idx = queue[head];
    head += 1;
    const cx = idx % w;
    const cy = (idx - cx) / w;
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (!dx && !dy) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 1 || nx >= w - 1 || ny < 1 || ny >= h - 1) continue;
        const ni = ny * w + nx;
        if (state[ni] === 1) {
          state[ni] = 2;
          queue.push(ni);
        }
      }
    }
  }

  const edge = new Uint8Array(w * h);
  for (let i = 0; i < state.length; i += 1) {
    if (state[i] === 2) edge[i] = 1;
  }

  const visited = new Uint8Array(w * h);
  const rawPaths: [number, number][][] = [];
  const offsets = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ];
  // 1-2 像素的小断口也要接上，避免线稿碎成一段段短划。
  const gapOffsets: [number, number][] = [];
  for (let gy = -2; gy <= 2; gy += 1) {
    for (let gx = -2; gx <= 2; gx += 1) {
      if (Math.max(Math.abs(gx), Math.abs(gy)) === 2) gapOffsets.push([gx, gy]);
    }
  }
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const start = y * w + x;
      if (!edge[start] || visited[start]) continue;
      const path: [number, number][] = [[x, y]];
      visited[start] = 1;
      let cx = x;
      let cy = y;
      let dx = 0;
      let dy = 0;
      for (let step = 0; step < 900; step += 1) {
        let bestX = -1;
        let bestY = -1;
        let bestScore = -Infinity;
        for (const [ox, oy] of offsets) {
          const nx = cx + ox;
          const ny = cy + oy;
          if (nx < 1 || nx >= w - 1 || ny < 1 || ny >= h - 1) continue;
          const ni = ny * w + nx;
          if (!edge[ni] || visited[ni]) continue;
          const len = Math.hypot(ox, oy);
          const score = dx || dy ? (ox * dx + oy * dy) / len : -len;
          if (score > bestScore) {
            bestScore = score;
            bestX = nx;
            bestY = ny;
          }
        }
        if (bestX < 0 && (dx || dy)) {
          // 邻域走不通时，跨过 1-2 像素断口找方向最顺的下一段。
          const dirLen = Math.hypot(dx, dy);
          for (const [ox, oy] of gapOffsets) {
            const nx = cx + ox;
            const ny = cy + oy;
            if (nx < 1 || nx >= w - 1 || ny < 1 || ny >= h - 1) continue;
            const ni = ny * w + nx;
            if (!edge[ni] || visited[ni]) continue;
            const len = Math.hypot(ox, oy);
            const align = (ox * dx + oy * dy) / (len * dirLen);
            if (align < 0.25) continue;
            const score = align - len * 0.04;
            if (score > bestScore) {
              bestScore = score;
              bestX = nx;
              bestY = ny;
            }
          }
        }
        if (bestX < 0) break;
        dx = bestX - cx;
        dy = bestY - cy;
        cx = bestX;
        cy = bestY;
        visited[cy * w + cx] = 1;
        path.push([cx, cy]);
      }
      if (path.length >= 3) rawPaths.push(path);
    }
  }

  if (!rawPaths.length) return [];

  // 路径平滑一遍，再按总点数限制抽稀，避免每帧描太多段。
  const smoothed = rawPaths.map((path) => {
    if (path.length < 3) return path;
    const out: [number, number][] = [path[0]];
    for (let i = 1; i < path.length - 1; i += 1) {
      const a = path[i - 1];
      const b = path[i];
      const c = path[i + 1];
      out.push([(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4]);
    }
    out.push(path[path.length - 1]);
    return out;
  });

  let total = smoothed.reduce((sum, p) => sum + p.length, 0);
  let step = 1;
  while (total > 18000 && step < 4) {
    step += 1;
    total = smoothed.reduce((sum, p) => sum + Math.ceil(p.length / step), 0);
  }

  const result: ContourPath[] = [];
  for (const path of smoothed) {
    const pts: [number, number][] = [];
    for (let i = 0; i < path.length; i += step) {
      pts.push([path[i][0] * FX, path[i][1] * FY]);
    }
    const last = path[path.length - 1];
    pts.push([last[0] * FX, last[1] * FY]);
    if (pts.length >= 2) result.push({ pts });
  }
  return result;
}

/** 设置弹窗里的小预览：把轮廓画在深色画布上。 */
export function drawContourPreview(canvas: HTMLCanvasElement, paths: ContourPath[]): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0d1a14');
  bg.addColorStop(1, '#070b09');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(126, 240, 205, 0.9)';
  ctx.lineWidth = 2.1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.save();
  ctx.scale(w / ART_W, h / ART_H);
  ctx.lineWidth *= ART_W / w;
  ctx.beginPath();
  for (const path of paths) {
    path.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  }
  ctx.stroke();
  ctx.restore();
}

/** 供启动动画与设置预览共用的平滑工具。 */
export function smooth01(n: number): number {
  const t = clamp01(n);
  return t * t * (3 - 2 * t);
}
