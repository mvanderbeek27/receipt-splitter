"use client";

import Link from "next/link";
import { Suspense, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Avatar, Household, useHousehold } from "@/components/Household";
import { ReceiptStrip } from "@/components/ReceiptStrip";
import { Review } from "@/components/Review";
import { api, joinLink, type Bill } from "@/lib/client";
import { formatCents, sumCents } from "@/lib/money";
import type { ItemLine, Receipt } from "@/lib/receipt";
import { splitBill, type Claim, type PersonShare, type Split } from "@/lib/split";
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
  const [bill, setBill] = useState<Bill | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [editing, setEditing] = useState<Receipt | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(0); // claim requests in flight; polling waits for them

  // Poll for changes from other phones. The server answers "unchanged" cheaply when nothing moved.
  const refresh = useCallback(async () => {
    if (pending.current > 0 || document.hidden) return;
    try {
      const data = await api<{ bill?: Bill; unchanged?: boolean }>(`/api/bills/${id}${bill ? `?v=${bill.version}` : ""}`);
      if (pending.current > 0) return; // a tap happened while this was in flight; its answer wins
      if (data.bill) setBill(data.bill);
      setLoadError(null);
    } catch (error) {
      if (!bill) setLoadError(error instanceof Error ? error.message : "Couldn't load this bill.");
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
    () => (bill ? splitBill(bill.receipt, bill.claims, roommates.map((r) => r.id)) : null),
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

  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-4 pb-40 pt-4">
      <Link href="/" className="inline-flex h-11 items-center text-accent">
        ‹ Bills
      </Link>

      <Header bill={bill} />
      {open && <ShareCard code={bill.code} prominent={isPayer} />}

      <Progress claimedCents={claimedCents} totalCents={split.grandTotalCents} unclaimedCount={new Set(split.unclaimedItemIds).size} />

      <section aria-label="Items" className="mt-4">
        <p className="mb-2 text-sm text-muted">{open ? "Tap what you had. Tap again to undo." : "This bill is closed."}</p>
        <ul className="space-y-2">
          {bill.receipt.items.map((item) => (
            <ItemRow
              key={item.id}
              item={item}
              claims={bill.claims.filter((c) => c.itemId === item.id)}
              myCents={mine?.lines.find((l) => l.itemId === item.id)?.cents ?? null}
              overclaimed={split.overclaimedItemIds.includes(item.id)}
              photoUrl={bill.hasPhoto ? photoUrl : null}
              disabled={!open}
              onChange={(c) => void changeClaim({ itemId: item.id, ...c })}
            />
          ))}
        </ul>
      </section>

      <Extras receipt={bill.receipt} />

      {isPayer && open && (
        <button
          type="button"
          onClick={() => setEditing(structuredClone(bill.receipt))}
          className="mt-4 h-12 w-full rounded-xl border border-line font-medium"
        >
          Edit receipt
        </button>
      )}

      <Everyone split={split} payerId={bill.payerId} />

      <MyShareBar share={mine ?? null} isPayer={isPayer} owedCents={sumCents(split.people.filter((p) => p.roommateId !== me.id).map((p) => p.totalCents))} />
      {toast && <Toast text={toast} />}
    </main>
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
  disabled,
  onChange,
}: {
  item: ItemLine;
  claims: Claim[];
  myCents: number | null;
  overclaimed: boolean;
  photoUrl: string | null;
  disabled: boolean;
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
          disabled={disabled}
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

          {!disabled && item.qty > 1 && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm">How many did you have?</span>
              <Stepper
                value={myClaim?.units ?? null}
                max={item.qty}
                onChange={(units) => onChange({ roommateId: me.id, units })}
              />
            </div>
          )}

          {!disabled && (
            <button
              type="button"
              disabled={everyone}
              onClick={() => onChange({ everyone: true })}
              className="h-11 w-full rounded-xl border border-line text-sm font-medium disabled:opacity-50"
            >
              {everyone ? "Split with everyone ✓" : "Split with everyone"}
            </button>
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
                  {!disabled && (
                    <button
                      type="button"
                      onClick={() => onChange({ roommateId: c.roommateId, units: 0 })}
                      className="h-9 px-2 text-muted"
                      aria-label={`Remove ${byId.get(c.roommateId)?.name ?? "this person"}`}
                    >
                      Remove
                    </button>
                  )}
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

function Everyone({ split, payerId }: { split: Split; payerId: number }) {
  const { byId } = useHousehold();
  const people = split.people.filter((p) => p.totalCents !== 0 || p.roommateId === payerId);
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
            </span>
            <span className="font-medium tabular-nums">{formatCents(p.totalCents)}</span>
          </li>
        ))}
        {split.unclaimedTotalCents !== 0 && (
          <li className="flex items-center gap-3 px-4 py-3 text-muted">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-dashed border-line">?</span>
            <span className="flex-1">Not claimed yet</span>
            <span className="tabular-nums">{formatCents(split.unclaimedTotalCents)}</span>
          </li>
        )}
      </ul>
    </section>
  );
}

function MyShareBar({ share, isPayer, owedCents }: { share: PersonShare | null; isPayer: boolean; owedCents: number }) {
  const [open, setOpen] = useState(false);
  const total = share?.totalCents ?? 0;
  const parts: [string, number][] = share
    ? [
        ["Items", share.itemsCents],
        ["Discounts", -share.discountCents],
        ["Tax", share.taxCents],
        ["Fees", share.feesCents],
        ["Tip", share.tipCents],
      ].filter(([, c]) => c !== 0) as [string, number][]
    : [];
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
