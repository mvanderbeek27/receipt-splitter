"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Avatar, Household, useHousehold } from "@/components/Household";
import { ReceiptStrip } from "@/components/ReceiptStrip";
import { ReceiptViewer } from "@/components/ReceiptViewer";
import { Review } from "@/components/Review";
import { api, ApiError, joinLink, type Bill } from "@/lib/client";
import { formatCents, sumCents } from "@/lib/money";
import type { ItemLine, Receipt } from "@/lib/receipt";
import { settle, splitBill, venmoPayLink, type Claim, type PersonShare, type Settlement } from "@/lib/split";
import { validateReceipt } from "@/lib/validate";

const POLL_MS = 3000;

// Route params are read inside <Suspense> so the page shell can still be prerendered (cacheComponents).
export default function BillPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<p className="py-20 text-center text-muted">Loading the bill…</p>}>
      <Household>
        <BillFromParams params={params} />
      </Household>
    </Suspense>
  );
}

function BillFromParams({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <BillScreen id={id} />;
}

type ClaimChange = { itemId: string } & ({ roommateId: number; units: number | null } | { everyone: true });

function BillScreen({ id }: { id: string }) {
  const { me, roommates } = useHousehold();
  const router = useRouter();
  const [bill, setBill] = useState<Bill | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [editing, setEditing] = useState<Receipt | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(0); // claim requests in flight; polling waits for them
  const gone = useRef(false);

  // Poll for changes from other phones. The server answers "unchanged" cheaply when nothing moved.
  const refresh = useCallback(async () => {
    if (pending.current > 0 || document.hidden || gone.current) return;
    try {
      const data = await api<{ bill?: Bill; unchanged?: boolean }>(`/api/bills/${id}${bill ? `?v=${bill.version}` : ""}`);
      if (pending.current > 0 || gone.current) return; // a tap happened while this was in flight; its answer wins
      if (data.bill) setBill(data.bill);
      setLoadError(null);
    } catch (error) {
      if (gone.current) return;
      if (bill && error instanceof ApiError && error.status === 404) {
        gone.current = true;
        setLoadError("This bill was deleted.");
      } else if (!bill) setLoadError(error instanceof Error ? error.message : "Couldn't load this bill.");
    }
  }, [id, bill]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load, then poll
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    const onVisible = () => !document.hidden && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const split = useMemo(
    () => (bill ? splitBill(bill.receipt, bill.claims, roommates.map((r) => r.id), { alcoholTipPct: bill.alcoholTipPct }) : null),
    [bill, roommates],
  );

  // Apply a claim change right away, then send it. On failure, show why and reload the truth.
  async function changeClaim(change: ClaimChange) {
    if (!bill) return;
    setBill({ ...bill, claims: applyClaim(bill.claims, change, roommates.map((r) => r.id)) });
    pending.current++;
    try {
      const { bill: fresh } = await api<{ bill: Bill }>(`/api/bills/${id}/claims`, { method: "POST", json: { ...change, byId: me.id } });
      pending.current--;
      if (pending.current === 0) setBill(fresh);
    } catch (error) {
      pending.current--;
      setToast(error instanceof Error ? error.message : "That didn't save.");
      if (pending.current === 0) {
        const data = await api<{ bill: Bill }>(`/api/bills/${id}`).catch(() => null);
        if (data) setBill(data.bill);
      }
    }
  }

  async function saveEdit() {
    if (!editing) return;
    setSaving(true);
    try {
      const { bill: fresh } = await api<{ bill: Bill }>(`/api/bills/${id}`, { method: "PUT", json: { editorId: me.id, receipt: editing } });
      setBill(fresh);
      setEditing(null);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Couldn't save the changes.");
    } finally {
      setSaving(false);
    }
  }

  // Payer-only changes (settings, close, reopen): send, then show the server's version.
  async function payerAction(path: string, method: "PATCH" | "POST", json: Record<string, unknown>) {
    try {
      const { bill: fresh } = await api<{ bill: Bill }>(`/api/bills/${id}/${path}`, { method, json: { ...json, editorId: me.id } });
      setBill(fresh);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "That didn't save.");
    }
  }

  async function deleteBill() {
    if (gone.current) return;
    gone.current = true;
    try {
      await api(`/api/bills/${id}`, { method: "DELETE", json: { editorId: me.id } });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) {
        gone.current = false;
        setToast(error instanceof Error ? error.message : "Couldn't delete the bill.");
        return;
      }
    }
    router.replace("/");
  }

  if (loadError)
    return (
      <main className="flex min-h-[80vh] flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-lg font-medium">{loadError}</p>
        <Link href="/" className="flex h-12 items-center rounded-xl bg-accent px-6 font-semibold text-white">
          Go home
        </Link>
      </main>
    );
  if (!bill || !split) return <p className="py-20 text-center text-muted">Loading the bill…</p>;

  const photoUrl = `/api/bills/${bill.id}/photo`;
  const isPayer = bill.payerId === me.id;
  const open = bill.status === "open";

  if (editing)
    return (
      <main className="mx-auto w-full max-w-xl flex-1 px-4 py-6">
        <button type="button" onClick={() => setEditing(null)} className="mb-3 h-11 text-accent">
          ‹ Cancel editing
        </button>
        <Review
          receipt={editing}
          onChange={setEditing}
          validation={validateReceipt(editing)}
          photoUrl={photoUrl}
          attempts={1}
          primary={{ label: "Save changes", onClick: () => void saveEdit(), busy: saving }}
        />
        {toast && <Toast text={toast} />}
      </main>
    );

  const mine = split.people.find((p) => p.roommateId === me.id);
  const claimedCents = split.grandTotalCents - split.unclaimedTotalCents;
  // While open, unclaimed items stay their own line; once closed they count as the payer's.
  const settled = settle(split, bill.payerId, bill.birthdayIds, { includeUnclaimed: !open });
  const myFinal = settled.find((r) => r.roommateId === me.id);
  const othersOwe = sumCents(settled.filter((r) => r.roommateId !== bill.payerId).map((r) => r.finalCents));

  if (!open)
    return (
      <main className="mx-auto w-full max-w-xl flex-1 px-4 pb-16 pt-4">
        <TopBar hasPhoto={bill.hasPhoto} photoUrl={photoUrl} />
        <Header bill={bill} />
        <Settled bill={bill} people={split.people} settled={settled} />
        {isPayer && (
          <button
            type="button"
            onClick={() => void payerAction("status", "POST", { status: "open" })}
            className="mt-6 h-12 w-full rounded-xl border border-line font-medium"
          >
            Reopen bill
          </button>
        )}
        {isPayer && <DeleteBill onDelete={deleteBill} />}
        {toast && <Toast text={toast} />}
      </main>
    );

  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-4 pb-40 pt-4">
      <TopBar hasPhoto={bill.hasPhoto} photoUrl={photoUrl} />

      <Header bill={bill} />
      <ShareCard code={bill.code} prominent={isPayer} />

      <Progress claimedCents={claimedCents} totalCents={split.grandTotalCents} unclaimedCount={new Set(split.unclaimedItemIds).size} />

      <section aria-label="Items" className="mt-4">
        <p className="mb-2 text-sm text-muted">Tap what you had. Tap again to undo.</p>
        <ul className="space-y-2">
          {bill.receipt.items.map((item) => (
            <ItemRow
              key={item.id}
              item={item}
              claims={bill.claims.filter((c) => c.itemId === item.id)}
              myCents={mine?.lines.find((l) => l.itemId === item.id)?.cents ?? null}
              overclaimed={split.overclaimedItemIds.includes(item.id)}
              photoUrl={bill.hasPhoto ? photoUrl : null}
              onChange={(c) => void changeClaim({ itemId: item.id, ...c })}
            />
          ))}
        </ul>
      </section>

      <Extras receipt={bill.receipt} />

      <Everyone settled={settled} unclaimedCents={split.unclaimedTotalCents} payerId={bill.payerId} birthdayIds={bill.birthdayIds} />

      {isPayer && (
        <PayerPanel
          bill={bill}
          settled={settled}
          unclaimedCents={split.unclaimedTotalCents}
          onEdit={() => setEditing(structuredClone(bill.receipt))}
          onSettings={(settings) => void payerAction("settings", "PATCH", settings)}
          onClose={() => void payerAction("status", "POST", { status: "closed" })}
        />
      )}
      {isPayer && <DeleteBill onDelete={deleteBill} />}

      <MyShareBar share={mine ?? null} finalCents={myFinal?.finalCents ?? 0} birthdayCents={myFinal?.birthdayCents ?? 0} isPayer={isPayer} owedCents={othersOwe} />
      {toast && <Toast text={toast} />}
    </main>
  );
}

function DeleteBill({ onDelete }: { onDelete: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!confirming)
    return (
      <button type="button" onClick={() => setConfirming(true)} className="mt-6 h-11 w-full text-sm font-medium text-bad">
        Delete bill
      </button>
    );

  return (
    <div className="mt-6 space-y-2 rounded-xl border border-bad/40 bg-bad/10 p-3">
      <p className="text-sm">Delete this bill for everyone? Everyone’s claims and the receipt photo go with it. This can’t be undone.</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="h-12 flex-1 rounded-xl border border-line font-medium">
          Keep it
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onDelete();
            } finally {
              setBusy(false);
            }
          }}
          className="h-12 flex-1 rounded-xl bg-bad font-semibold text-white disabled:opacity-60"
        >
          {busy ? "Deleting…" : "Delete bill"}
        </button>
      </div>
    </div>
  );
}

/** The same change the server will make, applied locally so the tap feels instant. */
function applyClaim(claims: Claim[], change: ClaimChange, roommateIds: number[]): Claim[] {
  if ("everyone" in change) {
    return [...claims.filter((c) => c.itemId !== change.itemId), ...roommateIds.map((roommateId) => ({ itemId: change.itemId, roommateId, units: null }))];
  }
  const rest = claims.filter((c) => !(c.itemId === change.itemId && c.roommateId === change.roommateId));
  return change.units === 0 ? rest : [...rest, { itemId: change.itemId, roommateId: change.roommateId, units: change.units }];
}

function TopBar({ hasPhoto, photoUrl }: { hasPhoto: boolean; photoUrl: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Link href="/" className="inline-flex h-11 items-center text-accent">
        ‹ Bills
      </Link>
      {hasPhoto && <ReceiptViewer photoUrl={photoUrl} />}
    </div>
  );
}

function Header({ bill }: { bill: Bill }) {
  const { byId } = useHousehold();
  const payer = byId.get(bill.payerId);
  return (
    <header className="mt-1 flex items-center gap-3">
      <Avatar person={payer} size="lg" />
      <div className="min-w-0">
        <h1 className="truncate text-2xl font-bold">{bill.receipt.merchant || "Receipt"}</h1>
        <p className="text-muted">
          {payer?.name ?? "Someone"} paid{bill.receipt.date ? ` · ${bill.receipt.date}` : ""}
        </p>
      </div>
    </header>
  );
}

function ShareCard({ code, prominent }: { code: string; prominent: boolean }) {
  const [copied, setCopied] = useState(false);
  async function send() {
    const url = joinLink(code);
    if (navigator.share) {
      try {
        await navigator.share({ title: "Claim your part of the bill", url });
        return;
      } catch {
        // Cancelled or not allowed: fall back to copying.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link", url);
    }
  }
  return (
    <section className={`mt-4 flex items-center gap-3 rounded-2xl border p-4 ${prominent ? "border-accent bg-surface" : "border-line bg-surface"}`}>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-muted">Code</p>
        <p className="font-mono text-3xl font-bold tracking-[0.25em]">{code}</p>
      </div>
      <button type="button" onClick={() => void send()} className="h-12 shrink-0 rounded-xl bg-accent px-5 font-semibold text-white">
        {copied ? "Copied ✓" : "Send link"}
      </button>
    </section>
  );
}

function Progress({ claimedCents, totalCents, unclaimedCount }: { claimedCents: number; totalCents: number; unclaimedCount: number }) {
  const pct = totalCents > 0 ? Math.min(100, Math.round((claimedCents / totalCents) * 100)) : 0;
  const done = unclaimedCount === 0;
  return (
    <section className="mt-4" aria-label="Claimed so far">
      <div className="flex justify-between text-sm">
        <span className="font-medium">{done ? "Everything’s claimed ✓" : `${unclaimedCount} item${unclaimedCount === 1 ? "" : "s"} left`}</span>
        <span className="text-muted">
          {formatCents(claimedCents)} of {formatCents(totalCents)}
        </span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-line">
        <div className={`h-full rounded-full transition-[width] ${done ? "bg-good" : "bg-accent"}`} style={{ width: `${pct}%` }} />
      </div>
    </section>
  );
}

function ItemRow({
  item,
  claims,
  myCents,
  overclaimed,
  photoUrl,
  onChange,
}: {
  item: ItemLine;
  claims: Claim[];
  myCents: number | null;
  overclaimed: boolean;
  photoUrl: string | null;
  onChange: (c: { roommateId: number; units: number | null } | { everyone: true }) => void;
}) {
  const { me, byId, roommates } = useHousehold();
  const [open, setOpen] = useState(false);
  const myClaim = claims.find((c) => c.roommateId === me.id);
  const mineNow = myClaim !== undefined;
  const everyone = roommates.length > 1 && roommates.every((r) => claims.some((c) => c.roommateId === r.id && c.units === null));

  return (
    <li className={`overflow-hidden rounded-2xl border transition-colors ${mineNow ? "border-accent bg-accent/10" : "border-line bg-surface"}`}>
      <div className="flex items-stretch">
        <button
          type="button"
          aria-pressed={mineNow}
          onClick={() => onChange({ roommateId: me.id, units: mineNow ? 0 : null })}
          className="flex min-h-16 min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
        >
          <span
            aria-hidden
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold ${mineNow ? "border-accent bg-accent text-white" : "border-line"}`}
          >
            {mineNow ? "✓" : ""}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">
              {item.qty > 1 && <span className="text-muted">{item.qty}× </span>}
              {item.name || "Item"}
            </span>
            <span className="mt-1 flex items-center gap-2">
              {claims.length > 0 ? (
                <span className="flex -space-x-1.5">
                  {claims.map((c) => (
                    <Avatar key={c.roommateId} person={byId.get(c.roommateId)} size="sm" ring />
                  ))}
                </span>
              ) : (
                <span className="text-xs text-muted">Nobody yet</span>
              )}
              {myClaim?.units != null && item.qty > 1 && <span className="text-xs text-muted">you: {myClaim.units} of {item.qty}</span>}
              {overclaimed && <span className="rounded bg-warn px-1.5 text-xs font-semibold text-black">too many claimed</span>}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className={`block tabular-nums ${mineNow ? "text-muted" : "font-medium"}`}>{formatCents(item.lineCents)}</span>
            {myCents !== null && myCents !== item.lineCents && <span className="block text-sm font-semibold tabular-nums text-accent">you {formatCents(myCents)}</span>}
          </span>
        </button>
        <button
          type="button"
          aria-label={`More options for ${item.name}`}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="w-12 shrink-0 border-l border-line text-xl text-muted"
        >
          {open ? "×" : "⋯"}
        </button>
      </div>

      {open && (
        <div className="space-y-3 border-t border-line px-4 py-3">
          {photoUrl && <ReceiptStrip photoUrl={photoUrl} yTop={item.yTop} yBottom={item.yBottom} />}

          {item.qty > 1 && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm">How many did you have?</span>
              <Stepper
                value={myClaim?.units ?? null}
                max={item.qty}
                onChange={(units) => onChange({ roommateId: me.id, units })}
              />
            </div>
          )}

          <button
            type="button"
            disabled={everyone}
            onClick={() => onChange({ everyone: true })}
            className="h-11 w-full rounded-xl border border-line text-sm font-medium disabled:opacity-50"
          >
            {everyone ? "Split with everyone ✓" : "Split with everyone"}
          </button>

          {roommates.some((r) => !claims.some((c) => c.roommateId === r.id)) && (
            <div>
              <p className="mb-1 text-xs text-muted">Add someone who had it:</p>
              <div className="flex flex-wrap gap-2">
                {roommates
                  .filter((r) => !claims.some((c) => c.roommateId === r.id))
                  .map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onChange({ roommateId: r.id, units: null })}
                      className="flex h-10 items-center gap-1.5 rounded-full border border-line pl-1 pr-3 text-sm"
                    >
                      <Avatar person={r} size="sm" />+ {r.name}
                    </button>
                  ))}
              </div>
            </div>
          )}

          {claims.length > 0 && (
            <ul className="space-y-1">
              {claims.map((c) => (
                <li key={c.roommateId} className="flex items-center gap-2 text-sm">
                  <Avatar person={byId.get(c.roommateId)} size="sm" />
                  <span className="flex-1">
                    {byId.get(c.roommateId)?.name ?? "Someone"}
                    {c.units !== null && item.qty > 1 && <span className="text-muted"> · {c.units} of {item.qty}</span>}
                  </span>
                  <button
                    type="button"
                    onClick={() => onChange({ roommateId: c.roommateId, units: 0 })}
                    className="h-9 px-2 text-muted"
                    aria-label={`Remove ${byId.get(c.roommateId)?.name ?? "this person"}`}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/** null = an even share; 1..max = that many. Going below 1 goes back to "even share". */
function Stepper({ value, max, onChange }: { value: number | null; max: number; onChange: (units: number | null) => void }) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        aria-label="One fewer"
        disabled={value === null}
        onClick={() => onChange(value === null || value <= 1 ? null : value - 1)}
        className="h-11 w-11 rounded-xl border border-line text-xl disabled:opacity-40"
      >
        −
      </button>
      <span className="w-16 text-center text-sm tabular-nums">{value === null ? "even" : `${value} of ${max}`}</span>
      <button
        type="button"
        aria-label="One more"
        disabled={value !== null && value >= max}
        onClick={() => onChange(value === null ? 1 : value + 1)}
        className="h-11 w-11 rounded-xl border border-line text-xl disabled:opacity-40"
      >
        +
      </button>
    </div>
  );
}

function Extras({ receipt }: { receipt: Receipt }) {
  const rows: [string, number][] = [
    ...receipt.discounts.map((d): [string, number] => [d.name || "Discount", -d.cents]),
    ...receipt.taxes.map((t): [string, number] => [t.name || "Tax", t.cents]),
    ...receipt.fees.map((f): [string, number] => [f.name || "Fee", f.cents]),
    ...(receipt.tipCents ? [["Tip", receipt.tipCents] as [string, number]] : []),
  ];
  if (rows.length === 0) return null;
  return (
    <section className="mt-4 rounded-2xl border border-line bg-surface px-4 py-3 text-sm">
      <p className="mb-1 text-muted">Shared in proportion to what each person had:</p>
      {rows.map(([name, cents], i) => (
        <div key={i} className="flex justify-between py-0.5">
          <span>{name}</span>
          <span className="tabular-nums">{formatCents(cents)}</span>
        </div>
      ))}
    </section>
  );
}

function Everyone({ settled, unclaimedCents, payerId, birthdayIds }: { settled: Settlement[]; unclaimedCents: number; payerId: number; birthdayIds: number[] }) {
  const { byId } = useHousehold();
  const people = settled.filter((p) => p.finalCents !== 0 || p.shareCents !== 0 || p.roommateId === payerId);
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Everyone</h2>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {people.map((p) => (
          <li key={p.roommateId} className="flex items-center gap-3 px-4 py-3">
            <Avatar person={byId.get(p.roommateId)} />
            <span className="flex-1">
              {byId.get(p.roommateId)?.name ?? "Someone"}
              {p.roommateId === payerId && <span className="text-sm text-muted"> · paid</span>}
              {birthdayIds.includes(p.roommateId) && <span className="text-sm text-muted"> · 🎂 on the house</span>}
            </span>
            <span className="font-medium tabular-nums">{formatCents(p.finalCents)}</span>
          </li>
        ))}
        {unclaimedCents !== 0 && (
          <li className="flex items-center gap-3 px-4 py-3 text-muted">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-dashed border-line">?</span>
            <span className="flex-1">Not claimed yet</span>
            <span className="tabular-nums">{formatCents(unclaimedCents)}</span>
          </li>
        )}
      </ul>
    </section>
  );
}

/** The payer's controls, kept below the list so claiming stays the main thing on screen. */
function PayerPanel({
  bill,
  settled,
  unclaimedCents,
  onEdit,
  onSettings,
  onClose,
}: {
  bill: Bill;
  settled: Settlement[];
  unclaimedCents: number;
  onEdit: () => void;
  onSettings: (s: { birthdayIds?: number[]; alcoholTipPct?: number }) => void;
  onClose: () => void;
}) {
  const { byId } = useHousehold();
  const [confirming, setConfirming] = useState(false);
  const hasAlcohol = bill.receipt.items.some((i) => i.category === "alcohol") && (bill.receipt.tipCents ?? 0) > 0;
  // Birthday candidates: everyone with a part in the bill.
  const people = settled.filter((p) => p.shareCents !== 0 || bill.birthdayIds.includes(p.roommateId));

  return (
    <section className="mt-6 space-y-4 rounded-2xl border border-line bg-surface p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">You paid</h2>

      {people.length > 1 && (
        <div>
          <p className="text-sm font-medium">🎂 Anyone’s birthday?</p>
          <p className="mb-2 text-xs text-muted">Their part gets split evenly between everyone else.</p>
          <div className="flex flex-wrap gap-2">
            {people.map((p) => {
              const on = bill.birthdayIds.includes(p.roommateId);
              return (
                <button
                  key={p.roommateId}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    onSettings({ birthdayIds: on ? bill.birthdayIds.filter((id) => id !== p.roommateId) : [...bill.birthdayIds, p.roommateId] })
                  }
                  className={`flex h-11 items-center gap-2 rounded-full border pl-1.5 pr-4 text-sm ${on ? "border-accent bg-accent/10 font-semibold" : "border-line"}`}
                >
                  <Avatar person={byId.get(p.roommateId)} size="sm" />
                  {byId.get(p.roommateId)?.name ?? "Someone"}
                  {on && " 🎂"}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {hasAlcohol && (
        <div>
          <p className="text-sm font-medium">Tip on drinks</p>
          <p className="mb-2 text-xs text-muted">How much alcohol counts when the tip is split. The tip total stays the same.</p>
          <div role="radiogroup" aria-label="Tip on drinks" className="grid grid-cols-3 overflow-hidden rounded-xl border border-line">
            {[
              [100, "Same as food"],
              [50, "Half"],
              [0, "None"],
            ].map(([pct, label]) => (
              <button
                key={pct}
                type="button"
                role="radio"
                aria-checked={bill.alcoholTipPct === pct}
                onClick={() => onSettings({ alcoholTipPct: pct as number })}
                className={`h-11 text-sm ${bill.alcoholTipPct === pct ? "bg-accent font-semibold text-white" : ""}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      <button type="button" onClick={onEdit} className="h-12 w-full rounded-xl border border-line font-medium">
        Edit receipt
      </button>

      {confirming && unclaimedCents !== 0 ? (
        <div className="space-y-2 rounded-xl bg-warn/20 p-3">
          <p className="text-sm">
            {formatCents(unclaimedCents)} isn’t claimed yet. If you close now, it counts as yours.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setConfirming(false)} className="h-12 flex-1 rounded-xl border border-line font-medium">
              Wait
            </button>
            <button type="button" onClick={onClose} className="h-12 flex-1 rounded-xl bg-accent font-semibold text-white">
              Close anyway
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => (unclaimedCents !== 0 ? setConfirming(true) : onClose())}
          className="h-12 w-full rounded-xl bg-accent font-semibold text-white"
        >
          Close bill and send totals
        </button>
      )}
    </section>
  );
}

/** A closed bill: one card per person with their items, extras and a Venmo button. */
function Settled({ bill, people, settled }: { bill: Bill; people: PersonShare[]; settled: Settlement[] }) {
  const { me, byId } = useHousehold();
  const payer = byId.get(bill.payerId);
  const note = `${bill.receipt.merchant || "Receipt"}${bill.receipt.date ? ` (${bill.receipt.date})` : ""}`;
  // My card first, then the others by amount.
  const rows = settled
    .filter((r) => r.finalCents !== 0 || r.shareCents !== 0 || r.roommateId === bill.payerId)
    .sort((a, b) => Number(b.roommateId === me.id) - Number(a.roommateId === me.id) || b.finalCents - a.finalCents);

  return (
    <section className="mt-4 space-y-3">
      <p className="rounded-xl bg-good px-4 py-3 font-semibold text-white">✓ Closed. Here’s what everyone owes {payer?.name ?? "the payer"}.</p>
      {me.id === bill.payerId && !payer?.venmo && <VenmoPrompt />}
      {rows.map((r) => (
        <PersonCard
          key={r.roommateId}
          row={r}
          share={people.find((p) => p.roommateId === r.roommateId)}
          isMe={r.roommateId === me.id}
          isPayer={r.roommateId === bill.payerId}
          birthday={bill.birthdayIds.includes(r.roommateId)}
          payLink={payer?.venmo && r.roommateId !== bill.payerId && r.finalCents > 0 ? venmoPayLink(payer.venmo, r.finalCents, note) : null}
          payerName={payer?.name ?? "the payer"}
        />
      ))}
    </section>
  );
}

function PersonCard({
  row,
  share,
  isMe,
  isPayer,
  birthday,
  payLink,
  payerName,
}: {
  row: Settlement;
  share: PersonShare | undefined;
  isMe: boolean;
  isPayer: boolean;
  birthday: boolean;
  payLink: string | null;
  payerName: string;
}) {
  const { byId } = useHousehold();
  const person = byId.get(row.roommateId);
  const extras: [string, number][] = (
    [
      ["Discounts", -(share?.discountCents ?? 0)],
      ["Tax", share?.taxCents ?? 0],
      ["Fees", share?.feesCents ?? 0],
      ["Tip", share?.tipCents ?? 0],
      ["Unclaimed items", row.unclaimedCents],
      [birthday ? "🎂 Covered by everyone" : "🎂 Birthday share", row.birthdayCents],
    ] as [string, number][]
  ).filter(([, c]) => c !== 0);

  return (
    <article className={`rounded-2xl border bg-surface p-4 ${isMe ? "border-accent shadow-md" : "border-line"}`}>
      <header className="flex items-center gap-3">
        <Avatar person={person} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">
            {person?.name ?? "Someone"}
            {isMe && <span className="text-muted"> (you)</span>}
          </p>
          <p className="text-sm text-muted">{isPayer ? "Paid the bill" : birthday ? "Birthday 🎂" : `Owes ${payerName}`}</p>
        </div>
        <p className="text-2xl font-bold tabular-nums">{formatCents(row.finalCents)}</p>
      </header>

      {(share?.lines.length ?? 0) > 0 && (
        <ul className="mt-3 space-y-0.5 border-t border-line pt-2 text-sm">
          {share!.lines.map((l) => (
            <li key={l.itemId} className="flex justify-between gap-3">
              <span className="min-w-0 truncate">
                {l.name}
                {l.portion && <span className="text-muted"> · {l.portion}</span>}
              </span>
              <span className="tabular-nums">{formatCents(l.cents)}</span>
            </li>
          ))}
        </ul>
      )}
      {extras.length > 0 && (
        <ul className="mt-2 space-y-0.5 border-t border-line pt-2 text-sm text-muted">
          {extras.map(([name, cents]) => (
            <li key={name} className="flex justify-between">
              <span>{name}</span>
              <span className="tabular-nums">{formatCents(cents)}</span>
            </li>
          ))}
        </ul>
      )}

      {payLink && (
        <a
          href={payLink}
          target="_blank"
          rel="noopener noreferrer"
          className={`mt-3 flex h-12 items-center justify-center rounded-xl font-semibold ${isMe ? "bg-[#008CFF] text-white" : "border border-line text-accent"}`}
        >
          {isMe ? `Pay ${payerName} ${formatCents(row.finalCents)} on Venmo` : "Venmo link"}
        </a>
      )}
    </article>
  );
}

/** Shown to a payer with no Venmo username, so roommates get a pay button. */
function VenmoPrompt() {
  const { me, reload } = useHousehold();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-2 rounded-2xl border border-warn bg-surface p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("/api/roommates", { method: "PATCH", json: { id: me.id, venmo: value } });
          await reload();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Couldn't save it.");
        }
      }}
    >
      <p className="font-medium">Add your Venmo username so they get a one-tap pay button.</p>
      <div className="flex gap-2">
        <input
          aria-label="Your Venmo username"
          placeholder="@username"
          autoCapitalize="none"
          autoCorrect="off"
          className="h-12 min-w-0 flex-1 rounded-xl border border-line bg-background px-4"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button type="submit" disabled={value.trim() === ""} className="h-12 rounded-xl bg-accent px-5 font-semibold text-white disabled:opacity-50">
          Save
        </button>
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}
    </form>
  );
}

function MyShareBar({ share, finalCents, birthdayCents, isPayer, owedCents }: { share: PersonShare | null; finalCents: number; birthdayCents: number; isPayer: boolean; owedCents: number }) {
  const [open, setOpen] = useState(false);
  const total = finalCents;
  const parts = (
    [
      ["Items", share?.itemsCents ?? 0],
      ["Discounts", -(share?.discountCents ?? 0)],
      ["Tax", share?.taxCents ?? 0],
      ["Fees", share?.feesCents ?? 0],
      ["Tip", share?.tipCents ?? 0],
      ["🎂 Birthday", birthdayCents],
    ] as [string, number][]
  ).filter(([, c]) => c !== 0);
  return (
    <div className="fixed inset-x-0 bottom-0 border-t border-line bg-background/95 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
      <div className="mx-auto max-w-xl">
        {open && parts.length > 0 && (
          <div className="mb-2 space-y-0.5 text-sm">
            {parts.map(([name, cents]) => (
              <div key={name} className="flex justify-between">
                <span className="text-muted">{name}</span>
                <span className="tabular-nums">{formatCents(cents)}</span>
              </div>
            ))}
          </div>
        )}
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center justify-between">
          <span className="text-left">
            <span className="block text-sm text-muted">{isPayer ? "Your part" : "You owe"}</span>
            <span className="block text-3xl font-bold tabular-nums">{formatCents(total)}</span>
          </span>
          {isPayer ? (
            <span className="text-right">
              <span className="block text-sm text-muted">Others owe you</span>
              <span className="block text-xl font-semibold tabular-nums text-good">{formatCents(owedCents)}</span>
            </span>
          ) : (
            <span className="text-sm text-accent">{open ? "Hide" : "Breakdown"}</span>
          )}
        </button>
      </div>
    </div>
  );
}

function Toast({ text }: { text: string }) {
  return (
    <p role="alert" className="fixed inset-x-4 bottom-32 z-20 mx-auto max-w-xl rounded-xl bg-bad px-4 py-3 text-white shadow-lg">
      {text}
    </p>
  );
}
