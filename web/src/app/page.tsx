"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Review } from "@/components/Review";
import { preparePhoto } from "@/lib/image";
import type { Receipt } from "@/lib/receipt";
import { validateReceipt } from "@/lib/validate";

type Stage =
  | { kind: "start" }
  | { kind: "reading"; photoUrl: string }
  | { kind: "review"; photoUrl: string; receipt: Receipt; attempts: number }
  | { kind: "error"; message: string };

const PASSCODE_KEY = "house-passcode";

function readPasscode(): string {
  try {
    return localStorage.getItem(PASSCODE_KEY) ?? "";
  } catch {
    return "";
  }
}

export default function Home() {
  const [stage, setStage] = useState<Stage>({ kind: "start" });
  const [needPasscode, setNeedPasscode] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const photoUrlRef = useRef<string | null>(null);
  const scanIdRef = useRef(0); // only the latest scan's response is used

  // Free the previous photo when a new one replaces it, and on leaving the page.
  useEffect(() => () => {
    if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
  }, []);

  async function scan(file: File) {
    const scanId = ++scanIdRef.current;
    let photo;
    try {
      photo = await preparePhoto(file);
    } catch {
      setStage({ kind: "error", message: "Couldn't open that photo. Try taking it again." });
      return;
    }
    if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
    photoUrlRef.current = photo.url;
    setStage({ kind: "reading", photoUrl: photo.url });

    const body = new FormData();
    body.append("photo", photo.blob, "receipt.jpg");
    try {
      const res = await fetch("/api/scan", { method: "POST", body, headers: { "x-house-passcode": readPasscode() } });
      const data = await res.json().catch(() => ({ error: "The server sent back something unreadable." }));
      if (scanId !== scanIdRef.current) return; // a newer photo replaced this one
      if (res.status === 401) {
        setNeedPasscode(true);
        setStage({ kind: "start" });
        return;
      }
      if (!res.ok || !data.receipt || !Array.isArray(data.receipt.items)) {
        setStage({ kind: "error", message: data.error ?? "Something went wrong." });
        return;
      }
      setStage({ kind: "review", photoUrl: photo.url, receipt: data.receipt, attempts: data.attempts });
    } catch {
      if (scanId !== scanIdRef.current) return;
      setStage({ kind: "error", message: "Couldn't reach the server. Check your connection and try again." });
    }
  }

  async function scanSample() {
    const res = await fetch("/sample-receipt.png");
    const blob = await res.blob();
    await scan(new File([blob], "sample-receipt.png", { type: blob.type }));
  }

  const validation = useMemo(() => (stage.kind === "review" ? validateReceipt(stage.receipt) : null), [stage]);

  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-4 py-6">
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // allow picking the same photo again
          if (file) void scan(file);
        }}
      />

      {needPasscode && <PasscodePrompt onDone={() => setNeedPasscode(false)} />}

      {stage.kind === "start" && !needPasscode && (
        <div className="flex min-h-[80vh] flex-col items-center justify-center gap-6 text-center">
          <div>
            <h1 className="text-3xl font-bold">Split a receipt</h1>
            <p className="mt-2 text-muted">Snap the receipt. You’ll check it before anyone sees it.</p>
          </div>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="h-16 w-full max-w-xs rounded-2xl bg-accent text-lg font-semibold text-white shadow-lg active:scale-[0.98]"
          >
            Scan receipt
          </button>
          <button type="button" onClick={() => void scanSample()} className="h-11 text-sm text-accent">
            Try the sample receipt
          </button>
        </div>
      )}

      {stage.kind === "reading" && (
        <div className="flex min-h-[80vh] flex-col items-center justify-center gap-6">
          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
          <img src={stage.photoUrl} alt="Your receipt" className="max-h-[50vh] rounded-lg opacity-60 shadow" />
          <div className="w-full max-w-xs space-y-2 text-center">
            <p className="font-medium">Reading the receipt…</p>
            <div className="h-1.5 overflow-hidden rounded-full bg-line">
              <div className="h-full w-1/3 animate-[slide_1.2s_ease-in-out_infinite] rounded-full bg-accent" />
            </div>
            <p className="text-sm text-muted">Usually under 10 seconds.</p>
          </div>
        </div>
      )}

      {stage.kind === "error" && (
        <div className="flex min-h-[80vh] flex-col items-center justify-center gap-4 text-center">
          <p className="text-lg font-medium">{stage.message}</p>
          <button type="button" onClick={() => fileRef.current?.click()} className="h-12 rounded-xl bg-accent px-6 font-semibold text-white">
            Try another photo
          </button>
          <button type="button" onClick={() => setStage({ kind: "start" })} className="h-11 text-sm text-accent">
            Back
          </button>
        </div>
      )}

      {stage.kind === "review" && validation && (
        <Review
          receipt={stage.receipt}
          onChange={(receipt) => setStage({ ...stage, receipt })}
          validation={validation}
          photoUrl={stage.photoUrl}
          attempts={stage.attempts}
          onRescan={() => fileRef.current?.click()}
        />
      )}
    </main>
  );
}

function PasscodePrompt({ onDone }: { onDone: () => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="flex min-h-[80vh] flex-col items-center justify-center gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          localStorage.setItem(PASSCODE_KEY, value);
        } catch {
          // Private browsing: it just won't be remembered.
        }
        onDone();
      }}
    >
      <h1 className="text-2xl font-bold">Household passcode</h1>
      <p className="text-muted">Ask whoever set this up. You only enter it once on this phone.</p>
      <input
        aria-label="Passcode"
        type="password"
        autoFocus
        className="h-12 w-full max-w-xs rounded-xl border border-line bg-surface px-4 text-center text-lg"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <button type="submit" className="h-12 w-full max-w-xs rounded-xl bg-accent font-semibold text-white">
        Save
      </button>
    </form>
  );
}
