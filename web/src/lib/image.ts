import { findPaper, outputSize, stretchContrast, warp, type Pixels, type Quad } from "./crop";

// Runs in the browser: crop a phone photo to the receipt paper and shrink it before upload.
// A 12 MP photo is 3-6 MB; 1600 px on the long side is plenty for the model to read.

const MAX_SIDE = 1600;
const WORK_SIDE = 2400;
const DETECT_SIDE = 400;

export interface PreparedPhoto {
  blob: Blob;
  /** Object URL of the prepared photo, for showing receipt strips. Revoke when done. */
  url: string;
}

function readPixels(bitmap: ImageBitmap, longSide: number): Pixels {
  const scale = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas isn't available");
  ctx.drawImage(bitmap, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  return { data, width, height };
}

function scaleQuad(quad: Quad, factor: number): Quad {
  return quad.map((p) => ({ x: p.x * factor, y: p.y * factor })) as Quad;
}

function cropToPaper(bitmap: ImageBitmap): Pixels | null {
  const small = readPixels(bitmap, DETECT_SIDE);
  const paper = findPaper(small);
  if (!paper) return null;
  const full = readPixels(bitmap, WORK_SIDE);
  const quad = scaleQuad(paper, full.width / small.width);
  const natural = outputSize(quad);
  const scale = Math.min(1, MAX_SIDE / Math.max(natural.width, natural.height));
  const cropped = warp(full, quad, Math.max(1, Math.round(natural.width * scale)), Math.max(1, Math.round(natural.height * scale)));
  stretchContrast(cropped);
  return cropped;
}

function toJpeg(pixels: Pixels): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas isn't available");
  ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't compress the photo"))), "image/jpeg", 0.85),
  );
}

export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  // "from-image" applies the EXIF rotation, so sideways phone photos come out upright.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    let cropped: Pixels | null = null;
    try {
      cropped = cropToPaper(bitmap);
    } catch {
      cropped = null;
    }
    const blob = await toJpeg(cropped ?? readPixels(bitmap, MAX_SIDE));
    return { blob, url: URL.createObjectURL(blob) };
  } finally {
    bitmap.close();
  }
}
