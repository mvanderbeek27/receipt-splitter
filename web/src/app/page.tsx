"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Camera } from "@/components/Camera";
import { Avatar, Household, useHousehold } from "@/components/Household";
import { Review } from "@/components/Review";
import { api, ApiError, type BillSummary } from "@/lib/client";
import { preparePhoto } from "@/lib/image";
import type { Receipt } from "@/lib/receipt";
import { validateReceipt } from "@/lib/validate";

type Stage =
  | { kind: "start" }
  | { kind: "reading"; photoUrl: string }
  | { kind: "review"; photoUrl: string; photo: Blob; receipt: Receipt; attempts: number }
  | { kind: "error"; message: string };

export default function Page() {
  return (
    <Household>
      <Home />
    </Household>
  );
}

function Home() {
  const router = useRouter();
  const { me } = useHousehold();
  const [stage, setStage] = useState<Stage>({ kind: "start" });
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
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
      const res = await fetch("/api/scan", { method: "POST", body });
      const data = await res.json().catch(() => ({ error: "The server sent back something unreadable." }));
      if (scanId !== scanIdRef.current) return; // a newer photo replaced this one
      if (res.status === 401) {
        window.location.reload(); // the household gate asks for the passcode again
        return;
      }
      if (!res.ok || !data.receipt || !Array.isArray(data.receipt.items)) {
        setStage({ kind: "error", message: data.error ?? "Something went wrong." });
        return;
      }
      setStage({ kind: "review", photoUrl: photo.url, photo: photo.blob, receipt: data.receipt, attempts: data.attempts });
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

  async function share() {
    if (stage.kind !== "review") return;
    setSharing(true);
    setShareError(null);
    const body = new FormData();
    body.append("payerId", String(me.id));
    body.append("receipt", JSON.stringify(stage.receipt));
    body.append("photo", stage.photo, "receipt.jpg");
    try {
      const { id } = await api<{ id: string }>("/api/bills", { method: "POST", body });
      router.push(`/b/${id}`);
    } catch (error) {
      setShareError(error instanceof Error ? error.message : "Couldn't share it.");
      setSharing(false);
    }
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

      {cameraOpen && (
        <Camera
          onCapture={(file) => {
            setCameraOpen(false);
            void scan(file);
          }}
          onClose={() => setCameraOpen(false)}
          onUnavailable={() => {
            setCameraOpen(false);
            fileRef.current?.click();
          }}
        />
      )}

      {stage.kind === "start" && <Start onScan={() => setCameraOpen(true)} onSample={() => void scanSample()} />}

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
          <button type="button" onClick={() => setCameraOpen(true)} className="h-12 rounded-xl bg-accent px-6 font-semibold text-white">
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
          onRescan={() => setCameraOpen(true)}
          primary={{ label: "Share with roommates", onClick: () => void share(), busy: sharing }}
        />
      )}
      {stage.kind === "review" && shareError && (
        <p role="alert" className="fixed inset-x-4 bottom-24 mx-auto max-w-xl rounded-xl bg-bad px-4 py-3 text-white shadow">
          {shareError}
        </p>
      )}
    </main>
  );
}

function Start({ onScan, onSample }: { onScan: () => void; onSample: () => void }) {
  const { me, switchPerson } = useHousehold();
  return (
    <div className="space-y-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Split</h1>
        <button type="button" onClick={switchPerson} className="flex h-11 items-center gap-2 rounded-full pl-1 pr-3 text-sm text-muted">
          <Avatar person={me} size="sm" />
          {me.name} · switch
        </button>
      </header>

      <section className="space-y-3">
        <button
          type="button"
          onClick={onScan}
          className="h-16 w-full rounded-2xl bg-accent text-lg font-semibold text-white shadow-lg active:scale-[0.98]"
        >
          Scan a receipt
        </button>
        <p className="text-center text-sm text-muted">You paid? Snap it. You’ll check it before anyone sees it.</p>
      </section>

      <JoinBox />
      <BillList />

      <button type="button" onClick={onSample} className="mx-auto block h-11 text-sm text-accent">
        Try the sample receipt
      </button>
    </div>
  );
}

function JoinBox() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="rounded-2xl border border-line bg-surface p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const { id } = await api<{ id: string }>(`/api/join/${code}`);
          router.push(`/b/${id}`);
        } catch (err) {
          setError(err instanceof ApiError ? err.message : "Couldn't find that bill.");
          setBusy(false);
        }
      }}
    >
      <label htmlFor="join-code" className="font-semibold">
        Got a code?
      </label>
      <div className="mt-2 flex gap-2">
        <input
          id="join-code"
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={4}
          placeholder="ABCD"
          className="h-12 w-full min-w-0 rounded-xl border border-line bg-background px-4 text-center font-mono text-xl tracking-[0.4em] uppercase"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^a-z]/gi, "").toUpperCase())}
        />
        <button type="submit" disabled={code.length !== 4 || busy} className="h-12 shrink-0 rounded-xl bg-accent px-5 font-semibold text-white disabled:opacity-50">
          Join
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-bad">{error}</p>}
    </form>
  );
}

function BillList() {
  const { me, byId } = useHousehold();
  const [bills, setBills] = useState<BillSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api<{ bills: BillSummary[] }>("/api/bills")
      .then(({ bills }) => live && setBills(bills))
      .catch((err) => live && setError(err instanceof Error ? err.message : "Couldn't load bills."));
    return () => {
      live = false;
    };
  }, []);

  if (error) return <p className="text-center text-sm text-bad">{error}</p>;
  if (!bills) return <p className="text-center text-sm text-muted">Loading bills…</p>;
  if (bills.length === 0) return null;

  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Recent bills</h2>
      <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
        {bills.map((b) => {
          const payer = byId.get(b.payerId);
          const joined = b.claimerIds.includes(me.id) || b.payerId === me.id;
          return (
            <li key={b.id}>
              <Link href={`/b/${b.id}`} className="flex min-h-16 items-center gap-3 px-4 py-3 active:bg-background">
                <Avatar person={payer} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{b.merchant || "Receipt"}</p>
                  <p className="text-sm text-muted">
                    {payer?.name ?? "Someone"} paid · {new Date(b.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                  </p>
                </div>
                {b.status === "open" ? (
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${joined ? "bg-line text-muted" : "bg-accent text-white"}`}>
                    {joined ? "Open" : "Claim yours"}
                  </span>
                ) : (
                  <span className="text-xs text-muted">Closed</span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
