// Runs in the browser: shrink a phone photo before upload. A 12 MP photo is 3-6 MB;
// 1600 px on the long side is plenty for the model to read and uploads in a moment.

const MAX_SIDE = 1600;

export interface PreparedPhoto {
  blob: Blob;
  /** Object URL of the shrunk photo, for showing receipt strips. Revoke when done. */
  url: string;
}

export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  // "from-image" applies the EXIF rotation, so sideways phone photos come out upright.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas isn't available");
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't compress the photo"))), "image/jpeg", 0.85),
    );
    return { blob, url: URL.createObjectURL(blob) };
  } finally {
    bitmap.close();
  }
}
