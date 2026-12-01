import { describe, expect, it } from "vitest";
import { findPaper, outputSize, rectToQuad, warp, type Pixels, type Point, type Quad } from "./crop";

function inside(p: Point, quad: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross === 0) continue;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

function photo(width: number, height: number, paper: Quad | null, background: [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const onPaper = paper ? inside({ x: x + 0.5, y: y + 0.5 }, paper) : false;
      const textLine = onPaper && y % 12 < 3 && x % 40 > 8;
      const [r, g, b] = onPaper ? (textLine ? [40, 40, 40] : [242, 240, 232]) : background;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  return { data, width, height };
}

function near(a: Point, b: Point, tolerance: number) {
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(tolerance);
}

describe("findPaper", () => {
  it("finds a tilted receipt on a dark table", () => {
    const paper: Quad = [
      { x: 120, y: 30 },
      { x: 250, y: 45 },
      { x: 225, y: 370 },
      { x: 95, y: 355 },
    ];
    const quad = findPaper(photo(300, 400, paper, [90, 60, 40]));
    expect(quad).not.toBeNull();
    quad!.forEach((corner, i) => near(corner, paper[i], 14));
  });

  it("gives up when the paper fills the whole photo", () => {
    const all: Quad = [
      { x: 0, y: 0 },
      { x: 300, y: 0 },
      { x: 300, y: 400 },
      { x: 0, y: 400 },
    ];
    expect(findPaper(photo(300, 400, all, [0, 0, 0]))).toBeNull();
  });

  it("gives up when there is no paper", () => {
    expect(findPaper(photo(300, 400, null, [90, 60, 40]))).toBeNull();
  });
});

describe("warp", () => {
  it("maps the output corners onto the quad", () => {
    const quad: Quad = [
      { x: 10, y: 20 },
      { x: 110, y: 25 },
      { x: 100, y: 220 },
      { x: 5, y: 210 },
    ];
    const map = rectToQuad(100, 200, quad);
    near(map(0, 0), quad[0], 1e-6);
    near(map(100, 0), quad[1], 1e-6);
    near(map(100, 200), quad[2], 1e-6);
    near(map(0, 200), quad[3], 1e-6);
  });

  it("straightens the paper so the output is mostly paper", () => {
    const paper: Quad = [
      { x: 120, y: 30 },
      { x: 250, y: 45 },
      { x: 225, y: 370 },
      { x: 95, y: 355 },
    ];
    const source = photo(300, 400, paper, [90, 60, 40]);
    const quad = findPaper(source)!;
    const size = outputSize(quad);
    expect(size.height).toBeGreaterThan(size.width * 2);
    const out = warp(source, quad, size.width, size.height);
    let background = 0;
    for (let i = 0; i < out.data.length; i += 4) if (out.data[i] === 90 && out.data[i + 1] === 60) background++;
    expect(background / (size.width * size.height)).toBeLessThan(0.1);
  });
});
