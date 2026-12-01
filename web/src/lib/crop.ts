export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export type Quad = [topLeft: Point, topRight: Point, bottomRight: Point, bottomLeft: Point];

const MIN_PAPER_SHARE = 0.08;
const MAX_PAPER_SHARE_OF_BOX = 0.97;
const MIN_QUAD_FILL = 0.75;
const EDGE_PAD = 0.008;

function whiteness(data: Uint8ClampedArray, i: number): number {
  return Math.min(data[i], data[i + 1], data[i + 2]);
}

function otsuThreshold(values: Uint8Array): number {
  const histogram = new Array<number>(256).fill(0);
  for (const v of values) histogram[v]++;
  const total = values.length;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) sumAll += t * histogram[t];
  let sumBelow = 0;
  let countBelow = 0;
  let best = 0;
  let bestVariance = -1;
  for (let t = 0; t < 256; t++) {
    countBelow += histogram[t];
    if (countBelow === 0) continue;
    const countAbove = total - countBelow;
    if (countAbove === 0) break;
    sumBelow += t * histogram[t];
    const meanBelow = sumBelow / countBelow;
    const meanAbove = (sumAll - sumBelow) / countAbove;
    const variance = countBelow * countAbove * (meanBelow - meanAbove) ** 2;
    if (variance > bestVariance) {
      bestVariance = variance;
      best = t;
    }
  }
  return best;
}

function closeGaps(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array<ArrayBuffer> {
  const grow = (src: Uint8Array, keep: 0 | 1) => {
    const out = new Uint8Array(src.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let hit = false;
        for (let dy = -radius; dy <= radius && !hit; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -radius; dx <= radius; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            if (src[yy * width + xx] === keep) {
              hit = true;
              break;
            }
          }
        }
        out[y * width + x] = hit === (keep === 1) ? 1 : 0;
      }
    }
    return out;
  };
  return grow(grow(mask, 1), 0);
}

function largestComponent(mask: Uint8Array, width: number, height: number): number[] {
  const seen = new Uint8Array(mask.length);
  let best: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    const members: number[] = [];
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      members.push(i);
      const x = i % width;
      const y = (i - x) / width;
      const neighbours = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1];
      for (const n of neighbours) {
        if (n >= 0 && mask[n] && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    if (members.length > best.length) best = members;
  }
  return best;
}

function polygonArea(points: Point[]): number {
  let twice = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    twice += a.x * b.y - b.x * a.y;
  }
  return Math.abs(twice) / 2;
}

function isConvex(quad: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const c = quad[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross === 0) return false;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

function padOutward(quad: Quad, width: number, height: number): Quad {
  const cx = quad.reduce((s, p) => s + p.x, 0) / 4;
  const cy = quad.reduce((s, p) => s + p.y, 0) / 4;
  const padX = width * EDGE_PAD;
  const padY = height * EDGE_PAD;
  return quad.map((p) => ({
    x: Math.min(width, Math.max(0, p.x + Math.sign(p.x - cx) * padX)),
    y: Math.min(height, Math.max(0, p.y + Math.sign(p.y - cy) * padY)),
  })) as Quad;
}

export function findPaper(pixels: Pixels): Quad | null {
  const { data, width, height } = pixels;
  const count = width * height;
  const values = new Uint8Array(count);
  for (let i = 0; i < count; i++) values[i] = whiteness(data, i * 4);
  const threshold = otsuThreshold(values);

  let mask = new Uint8Array(count);
  for (let i = 0; i < count; i++) mask[i] = values[i] > threshold ? 1 : 0;
  mask = closeGaps(mask, width, height, Math.max(1, Math.round(Math.min(width, height) / 100)));

  const paper = largestComponent(mask, width, height);
  if (paper.length < count * MIN_PAPER_SHARE) return null;

  let minX = width, maxX = 0, minY = height, maxY = 0;
  let tl = Infinity, br = -Infinity, tr = -Infinity, bl = Infinity;
  let topLeft: Point = { x: 0, y: 0 };
  let topRight: Point = { x: 0, y: 0 };
  let bottomRight: Point = { x: 0, y: 0 };
  let bottomLeft: Point = { x: 0, y: 0 };
  for (const i of paper) {
    const x = i % width;
    const y = (i - x) / width;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    if (x + y < tl) { tl = x + y; topLeft = { x, y }; }
    if (x + y > br) { br = x + y; bottomRight = { x: x + 1, y: y + 1 }; }
    if (x - y > tr) { tr = x - y; topRight = { x: x + 1, y }; }
    if (x - y < bl) { bl = x - y; bottomLeft = { x, y: y + 1 }; }
  }
  maxX += 1;
  maxY += 1;

  const touchesAllSides = minX === 0 && minY === 0 && maxX === width && maxY === height;
  if (touchesAllSides && paper.length > count * MAX_PAPER_SHARE_OF_BOX) return null;

  const quad: Quad = [topLeft, topRight, bottomRight, bottomLeft];
  const fitsQuad = isConvex(quad) && paper.length >= polygonArea(quad) * MIN_QUAD_FILL && polygonArea(quad) <= paper.length / MIN_QUAD_FILL;
  const box: Quad = [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
  const padded = padOutward(fitsQuad ? quad : box, width, height);
  return isConvex(padded) ? padded : padOutward(box, width, height);
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function outputSize(quad: Quad): { width: number; height: number } {
  const [tl, tr, br, bl] = quad;
  return {
    width: Math.max(1, Math.round((distance(tl, tr) + distance(bl, br)) / 2)),
    height: Math.max(1, Math.round((distance(tl, bl) + distance(tr, br)) / 2)),
  };
}

function solve(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const a = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    if (Math.abs(a[col][col]) < 1e-12) throw new Error("Corners don't form a usable shape");
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = a[r][col] / a[col][col];
      for (let c = col; c <= n; c++) a[r][c] -= factor * a[col][c];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

export function rectToQuad(width: number, height: number, quad: Quad): (x: number, y: number) => Point {
  const corners: Point[] = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  const rows: number[][] = [];
  const rhs: number[] = [];
  corners.forEach((from, i) => {
    const to = quad[i];
    rows.push([from.x, from.y, 1, 0, 0, 0, -from.x * to.x, -from.y * to.x]);
    rhs.push(to.x);
    rows.push([0, 0, 0, from.x, from.y, 1, -from.x * to.y, -from.y * to.y]);
    rhs.push(to.y);
  });
  const [a, b, c, d, e, f, g, h] = solve(rows, rhs);
  return (x, y) => {
    const w = g * x + h * y + 1;
    return { x: (a * x + b * y + c) / w, y: (d * x + e * y + f) / w };
  };
}

export function warp(source: Pixels, quad: Quad, width: number, height: number): Pixels {
  const map = rectToQuad(width, height, quad);
  const out = new Uint8ClampedArray(width * height * 4);
  const { data, width: sw, height: sh } = source;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = map(x + 0.5, y + 0.5);
      const fx = Math.min(sw - 1, Math.max(0, p.x - 0.5));
      const fy = Math.min(sh - 1, Math.max(0, p.y - 0.5));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(sw - 1, x0 + 1);
      const y1 = Math.min(sh - 1, y0 + 1);
      const wx = fx - x0;
      const wy = fy - y0;
      const o = (y * width + x) * 4;
      for (let ch = 0; ch < 4; ch++) {
        const top = data[(y0 * sw + x0) * 4 + ch] * (1 - wx) + data[(y0 * sw + x1) * 4 + ch] * wx;
        const bottom = data[(y1 * sw + x0) * 4 + ch] * (1 - wx) + data[(y1 * sw + x1) * 4 + ch] * wx;
        out[o + ch] = top * (1 - wy) + bottom * wy;
      }
    }
  }
  return { data: out, width, height };
}

export function stretchContrast(pixels: Pixels, lowShare = 0.01, highShare = 0.99): void {
  const { data } = pixels;
  const histogram = new Array<number>(256).fill(0);
  const count = data.length / 4;
  for (let i = 0; i < data.length; i += 4) histogram[Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])]++;
  let seen = 0;
  let low = 0;
  let high = 255;
  for (let t = 0; t < 256; t++) {
    seen += histogram[t];
    if (seen <= count * lowShare) low = t;
    if (seen < count * highShare) high = t + 1;
  }
  if (high - low < 40) return;
  const scale = 255 / (high - low);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (data[i] - low) * scale;
    data[i + 1] = (data[i + 1] - low) * scale;
    data[i + 2] = (data[i + 2] - low) * scale;
  }
}
