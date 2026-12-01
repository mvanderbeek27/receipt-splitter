"use client";

import { useEffect, useState } from "react";
import { formatCents, sumCents } from "@/lib/money";
import { newId, type AmountLine, type ItemLine, type Receipt } from "@/lib/receipt";
import { itemsNetCents, type Validation } from "@/lib/validate";
import { ItemList } from "./ItemList";
import { MoneyInput } from "./MoneyInput";
import { ReceiptStrip } from "./ReceiptStrip";

type AmountKey = "discounts" | "taxes" | "fees";

export function Review({
  receipt,
  onChange,
  validation,
  photoUrl,
  attempts,
  onRescan,
  primary,
}: {
  receipt: Receipt;
  onChange: (r: Receipt) => void;
  validation: Validation;
  photoUrl: string;
  attempts: number;
  onRescan?: () => void;
  /** The main button at the bottom, e.g. "Share with roommates" or "Save changes". */
  primary: { label: string; onClick: () => void; busy?: boolean };
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const suspects = new Set(validation.suspectIds);

  const updateItem = (id: string, patch: Partial<ItemLine>) =>
    onChange({ ...receipt, items: receipt.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) });
  const [removed, setRemoved] = useState<{ item: ItemLine; afterId: string | null } | null>(null);
  useEffect(() => {
    if (!removed) return;
    const timer = window.setTimeout(() => setRemoved(null), 5000);
    return () => window.clearTimeout(timer);
  }, [removed]);
  const removeItem = (id: string) => {
    const index = receipt.items.findIndex((it) => it.id === id);
    if (index < 0) return;
    setRemoved({ item: receipt.items[index], afterId: index > 0 ? receipt.items[index - 1].id : null });
    if (openId === id) setOpenId(null);
    onChange({ ...receipt, items: receipt.items.filter((it) => it.id !== id) });
  };
  const undoRemove = () => {
    if (!removed) return;
    const items = receipt.items.filter((it) => it.id !== removed.item.id);
    const after = removed.afterId === null ? -1 : items.findIndex((it) => it.id === removed.afterId);
    items.splice(removed.afterId !== null && after < 0 ? items.length : after + 1, 0, removed.item);
    onChange({ ...receipt, items });
    setRemoved(null);
  };
  const moveItem = (from: number, to: number) => {
    if (to < 0 || to >= receipt.items.length || from === to) return;
    const items = [...receipt.items];
    const [moved] = items.splice(from, 1);
    items.splice(to, 0, moved);
    onChange({ ...receipt, items });
  };
  const addItem = () => {
    const id = newId("i");
    onChange({ ...receipt, items: [...receipt.items, { id, name: "", qty: 1, lineCents: 0, category: "food", yTop: null, yBottom: null }] });
    setOpenId(id);
  };

  const updateAmount = (key: AmountKey, id: string, patch: Partial<AmountLine>) =>
    onChange({ ...receipt, [key]: receipt[key].map((a) => (a.id === id ? { ...a, ...patch } : a)) });
  const removeAmount = (key: AmountKey, id: string) => onChange({ ...receipt, [key]: receipt[key].filter((a) => a.id !== id) });
  const addAmount = (key: AmountKey, name: string) =>
    onChange({ ...receipt, [key]: [...receipt[key], { id: newId(key[0]), name, cents: 0, yTop: null, yBottom: null }] });

  // Adding a tip the receipt didn't print: if the total already added up, move it with the tip
  // so the check stays green (the total becomes "what was actually paid").
  const setTip = (tipCents: number | null) => {
    const totalCheck = validation.checks.find((c) => c.label.startsWith("Subtotal"));
    const delta = (tipCents ?? 0) - (receipt.tipCents ?? 0);
    const bumpTotal = totalCheck?.ok && receipt.totalCents !== null;
    onChange({ ...receipt, tipCents, totalCents: bumpTotal ? receipt.totalCents! + delta : receipt.totalCents });
  };
  const tipBase = receipt.subtotalCents ?? itemsNetCents(receipt);

  return (
    <div className="space-y-6 pb-32">
      <Banner validation={validation} attempts={attempts} />

      <header className="space-y-2">
        <input
          aria-label="Place"
          placeholder="Where was this?"
          className="w-full bg-transparent text-2xl font-semibold outline-none placeholder:text-muted"
          value={receipt.merchant}
          onChange={(e) => onChange({ ...receipt, merchant: e.target.value })}
        />
        {receipt.notes && <p className="text-sm text-muted">Reader’s note: {receipt.notes}</p>}
      </header>

      <section aria-labelledby="items-h" className="space-y-2">
        <h2 id="items-h" className="text-sm font-semibold uppercase tracking-wide text-muted">
          Items <span className="font-normal normal-case">· tap to edit · swipe left to delete · drag ⠿ to reorder</span>
        </h2>
        <ItemList
          items={receipt.items}
          suspects={suspects}
          openId={openId}
          photoUrl={photoUrl}
          onToggle={(id) => setOpenId(openId === id ? null : id)}
          onChange={updateItem}
          onRemove={removeItem}
          onMove={moveItem}
        />
        <AddButton onClick={addItem}>Add an item</AddButton>
      </section>

      <AmountSection
        title="Discounts"
        lines={receipt.discounts}
        suspects={suspects}
        photoUrl={photoUrl}
        sign="-"
        addLabel="Add a discount"
        onAdd={() => addAmount("discounts", "Discount")}
        onUpdate={(id, p) => updateAmount("discounts", id, p)}
        onRemove={(id) => removeAmount("discounts", id)}
      />

      <section aria-labelledby="totals-h" className="space-y-2">
        <h2 id="totals-h" className="text-sm font-semibold uppercase tracking-wide text-muted">
          Totals
        </h2>
        <div className="space-y-3 rounded-xl border border-line bg-surface p-3">
          <Row label="Subtotal (as printed)">
            <MoneyInput label="Subtotal" cents={receipt.subtotalCents} onChange={(c) => onChange({ ...receipt, subtotalCents: c })} className="w-32" />
          </Row>
          {receipt.taxes.map((t) => (
            <AmountRow key={t.id} line={t} onUpdate={(p) => updateAmount("taxes", t.id, p)} onRemove={() => removeAmount("taxes", t.id)} />
          ))}
          <AddButton onClick={() => addAmount("taxes", "Tax")}>Add a tax</AddButton>
          {receipt.fees.map((f) => (
            <AmountRow key={f.id} line={f} onUpdate={(p) => updateAmount("fees", f.id, p)} onRemove={() => removeAmount("fees", f.id)} />
          ))}
          <AddButton onClick={() => addAmount("fees", "Service charge")}>Add a fee or service charge</AddButton>

          <div className="space-y-2 border-t border-line pt-3">
            <Row label="Tip">
              <MoneyInput label="Tip" cents={receipt.tipCents} onChange={setTip} className="w-32" />
            </Row>
            <div className="flex gap-2">
              {[15, 18, 20, 22].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setTip(Math.round((tipBase * pct) / 100))}
                  className="h-11 flex-1 rounded-lg border border-line text-sm font-medium active:bg-line"
                >
                  {pct}%
                </button>
              ))}
              <button type="button" onClick={() => setTip(null)} className="h-11 flex-1 rounded-lg border border-line text-sm text-muted active:bg-line">
                None
              </button>
            </div>
          </div>

          <div className="border-t border-line pt-3">
            <Row label={<span className="font-semibold">Total paid</span>}>
              <MoneyInput label="Total" cents={receipt.totalCents} onChange={(c) => onChange({ ...receipt, totalCents: c })} className="w-32 font-semibold" />
            </Row>
          </div>
        </div>
      </section>

      <div className="fixed inset-x-0 bottom-0 border-t border-line bg-background/95 p-4 backdrop-blur">
        {removed && (
          <div role="status" className="mx-auto mb-3 flex max-w-xl items-center gap-3 rounded-xl bg-foreground px-4 py-2 text-background shadow-lg">
            <span className="min-w-0 flex-1 truncate">Removed {removed.item.name || "item"}</span>
            <button type="button" onClick={undoRemove} className="h-11 px-2 font-semibold text-accent">
              Undo
            </button>
          </div>
        )}
        <div className="mx-auto flex max-w-xl gap-3">
          {onRescan && (
            <button
              type="button"
              onClick={() => {
                setRemoved(null);
                onRescan();
              }} className="h-12 rounded-xl border border-line px-4 font-medium">
              Rescan
            </button>
          )}
          <button
            type="button"
            onClick={primary.onClick}
            disabled={primary.busy}
            className="h-12 flex-1 rounded-xl bg-accent font-semibold text-white disabled:opacity-60"
          >
            {primary.busy ? "Saving…" : primary.label}
          </button>
        </div>
      </div>
    </div>
  );
}

function Banner({ validation, attempts }: { validation: Validation; attempts: number }) {
  if (validation.ok) {
    return (
      <div role="status" className="sticky top-0 z-10 rounded-xl bg-good px-4 py-3 text-white shadow">
        <p className="font-semibold">✓ Everything adds up</p>
        <p className="text-sm opacity-90">
          {validation.checks.length === 0
            ? "The receipt printed no subtotal or total to check against."
            : attempts > 1
              ? "It took a second look, but the items, tax and total all match."
              : "The items, tax and total all match the receipt."}
        </p>
      </div>
    );
  }
  return (
    <div role="alert" className="sticky top-0 z-10 rounded-xl bg-bad px-4 py-3 text-white shadow">
      <p className="font-semibold">Something doesn’t add up</p>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
        {validation.messages.map((m) => (
          <li key={m}>{m}</li>
        ))}
      </ul>
      {validation.suspectIds.length > 0 && <p className="mt-1 text-sm opacity-90">Lines to check are marked below.</p>}
    </div>
  );
}

function AmountSection({
  title,
  lines,
  suspects,
  photoUrl,
  sign,
  addLabel,
  onAdd,
  onUpdate,
  onRemove,
}: {
  title: string;
  lines: AmountLine[];
  suspects: Set<string>;
  photoUrl: string;
  sign: string;
  addLabel: string;
  onAdd: () => void;
  onUpdate: (id: string, patch: Partial<AmountLine>) => void;
  onRemove: (id: string) => void;
}) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
        {title}
        {lines.length > 0 && <span className="font-normal normal-case"> · {sign}{formatCents(sumCents(lines.map((l) => l.cents)))}</span>}
      </h2>
      {lines.length > 0 && (
        <div className="space-y-3 rounded-xl border border-line bg-surface p-3">
          {lines.map((l) => (
            <div key={l.id} className={suspects.has(l.id) ? "rounded-lg bg-warn/15 p-1" : ""}>
              <AmountRow line={l} acceptMinus onUpdate={(p) => onUpdate(l.id, p)} onRemove={() => onRemove(l.id)} />
              {l.yTop !== null && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-sm text-accent">See it on the receipt</summary>
                  <div className="mt-2">
                    <ReceiptStrip photoUrl={photoUrl} yTop={l.yTop} yBottom={l.yBottom} />
                  </div>
                </details>
              )}
            </div>
          ))}
        </div>
      )}
      <AddButton onClick={onAdd}>{addLabel}</AddButton>
    </section>
  );
}

function AmountRow({
  line,
  onUpdate,
  onRemove,
  acceptMinus = false,
}: {
  line: AmountLine;
  onUpdate: (p: Partial<AmountLine>) => void;
  onRemove: () => void;
  /** Discounts: "-3.00" as typed from the receipt means 3.00 off. */
  acceptMinus?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        aria-label="Name"
        className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 outline-none"
        value={line.name}
        onChange={(e) => onUpdate({ name: e.target.value })}
      />
      <MoneyInput
        label={`${line.name} amount`}
        cents={line.cents}
        allowNegative={acceptMinus}
        onChange={(c) => onUpdate({ cents: Math.abs(c ?? 0) })}
        className="w-28"
      />
      <button type="button" onClick={onRemove} aria-label={`Remove ${line.name}`} className="h-11 w-11 shrink-0 rounded-lg text-xl text-muted active:bg-line">
        ×
      </button>
    </div>
  );
}

function Row({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span>{label}</span>
      {children}
    </div>
  );
}

function AddButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="h-11 text-sm font-medium text-accent">
      + {children}
    </button>
  );
}
