"use client";

import { useEffect, useRef, useState } from "react";

export function ReceiptViewer({ photoUrl, className = "" }: { photoUrl: string; className?: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setZoomed(false);
          setFailed(false);
          setOpen(true);
        }}
        className={`flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-medium ${className}`}
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 2h12v20l-3-2-3 2-3-2-3 2z" />
          <path d="M9 7h6M9 11h6M9 15h4" />
        </svg>
        View receipt
      </button>
      <dialog
        ref={dialogRef}
        onClose={() => setOpen(false)}
        aria-label="Receipt photo"
        className="m-0 h-dvh max-h-none w-screen max-w-none bg-black/95 p-0 text-white backdrop:bg-black/80"
      >
        {open && (
          <div className="flex h-full flex-col">
            <div className="flex shrink-0 items-center justify-between gap-2 px-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
              <button type="button" onClick={() => setZoomed((z) => !z)} className="h-11 rounded-full px-4 text-sm font-medium">
                {zoomed ? "Zoom out" : "Zoom in"}
              </button>
              <button type="button" onClick={() => setOpen(false)} className="h-11 rounded-full bg-white/15 px-5 text-sm font-semibold">
                Done
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto overscroll-contain px-2 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
              {failed ? (
                <p className="py-20 text-center text-white/70">Couldn’t load the receipt photo.</p>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- a private API image, not an optimizable asset
                <img
                  src={photoUrl}
                  alt="The receipt"
                  onClick={() => setZoomed((z) => !z)}
                  onError={() => setFailed(true)}
                  className={zoomed ? "w-[250%] max-w-none" : "mx-auto w-full max-w-xl"}
                />
              )}
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
