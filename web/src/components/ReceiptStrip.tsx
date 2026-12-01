"use client";

import { useEffect, useRef, useState } from "react";

// Shows the slice of the receipt photo around one line. The model's positions are
// estimates, so the slice is padded generously and the whole photo is one tap away.

const PAD = 0.04; // fraction of the image height added above and below

export function ReceiptStrip({ photoUrl, yTop, yBottom }: { photoUrl: string; yTop: number | null; yBottom: number | null }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [showWhole, setShowWhole] = useState(false);
  const hasBand = yTop !== null && yBottom !== null;

  useEffect(() => {
    if (!hasBand || showWhole) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      const canvas = canvasRef.current;
      if (cancelled || !canvas) return;
      const top = Math.max(0, (yTop - PAD) * img.naturalHeight);
      const bottom = Math.min(img.naturalHeight, (yBottom + PAD) * img.naturalHeight);
      const sliceHeight = Math.max(1, bottom - top);
      canvas.width = img.naturalWidth;
      canvas.height = sliceHeight;
      canvas.getContext("2d")?.drawImage(img, 0, top, img.naturalWidth, sliceHeight, 0, 0, img.naturalWidth, sliceHeight);
    };
    img.onerror = () => {
      if (!cancelled) setShowWhole(true);
    };
    img.src = photoUrl;
    return () => {
      cancelled = true;
    };
  }, [photoUrl, yTop, yBottom, hasBand, showWhole]);

  return (
    <div className="space-y-1">
      {hasBand && !showWhole ? (
        <canvas ref={canvasRef} className="w-full rounded-md border border-line" aria-label="This line on the receipt photo" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- a local object URL, not an optimizable asset
        <img src={photoUrl} alt="The whole receipt" className="max-h-[70vh] w-full rounded-md border border-line object-contain" />
      )}
      {hasBand && (
        <button type="button" onClick={() => setShowWhole((v) => !v)} className="text-sm text-accent underline-offset-2 hover:underline">
          {showWhole ? "Show just this line" : "Show the whole receipt"}
        </button>
      )}
    </div>
  );
}
