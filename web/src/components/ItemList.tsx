"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { formatCents } from "@/lib/money";
import type { Category, ItemLine } from "@/lib/receipt";
import { MoneyInput } from "./MoneyInput";
import { ReceiptStrip } from "./ReceiptStrip";

const CATEGORIES: { value: Category; label: string }[] = [
  { value: "food", label: "Food" },
  { value: "drink", label: "Drink" },
  { value: "alcohol", label: "Alcohol" },
  { value: "household", label: "Household" },
  { value: "other", label: "Other" },
];

const SWIPE_DELETE_FRACTION = 0.6;
const REVEAL_PX = 88;
const SWIPE_SETTLE_MS = 180;
const DIRECTION_LOCK_PX = 8;
const SCREEN_EDGE_GUARD_PX = 24;
const EDGE_SCROLL_ZONE_PX = 90;
const BOTTOM_BAR_PX = 90;
const EDGE_SCROLL_SPEED_PX = 12;

interface Drag {
  pointerId: number;
  from: number;
  over: number;
  startPageY: number;
  lastClientY: number;
  dy: number;
  tops: number[];
  heights: number[];
}

export function ItemList({
  items,
  suspects,
  openId,
  photoUrl,
  onToggle,
  onChange,
  onRemove,
  onMove,
}: {
  items: ItemLine[];
  suspects: Set<string>;
  openId: string | null;
  photoUrl: string;
  onToggle: (id: string) => void;
  onChange: (id: string, patch: Partial<ItemLine>) => void;
  onRemove: (id: string) => void;
  onMove: (from: number, to: number) => void;
}) {
  const rowRefs = useRef<(HTMLLIElement | null)[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const frame = useRef<number | null>(null);
  const [revealedId, setRevealedId] = useState<string | null>(null);

  useEffect(() => {
    if (!revealedId) return;
    const closeOnOutsideTouch = (e: PointerEvent) => {
      const row = e.target instanceof Element ? e.target.closest("[data-item-id]") : null;
      if (row?.getAttribute("data-item-id") !== revealedId) setRevealedId(null);
    };
    document.addEventListener("pointerdown", closeOnOutsideTouch);
    return () => document.removeEventListener("pointerdown", closeOnOutsideTouch);
  }, [revealedId]);

  const update = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  const positionAt = (d: Drag, clientY: number): Drag => {
    const listTop = d.tops[0];
    const listBottom = d.tops[d.tops.length - 1] + d.heights[d.heights.length - 1];
    const rawDy = clientY + window.scrollY - d.startPageY;
    const dy = Math.max(listTop - d.tops[d.from], Math.min(listBottom - d.tops[d.from] - d.heights[d.from], rawDy));
    const center = d.tops[d.from] + d.heights[d.from] / 2 + dy;
    return { ...d, dy, over: overIndex(d, center), lastClientY: clientY };
  };

  const edgeScroll = () => {
    const d = dragRef.current;
    if (!d) return;
    const y = d.lastClientY;
    const bottomEdge = window.innerHeight - BOTTOM_BAR_PX;
    const step = y < EDGE_SCROLL_ZONE_PX ? -EDGE_SCROLL_SPEED_PX : y > bottomEdge - EDGE_SCROLL_ZONE_PX ? EDGE_SCROLL_SPEED_PX : 0;
    if (step !== 0) {
      const before = window.scrollY;
      window.scrollBy(0, step);
      if (window.scrollY !== before) update(positionAt(d, y));
    }
    frame.current = requestAnimationFrame(edgeScroll);
  };

  const stopEdgeScroll = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };

  useEffect(() => stopEdgeScroll, []);

  const startDrag = (index: number, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragRef.current || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    const rows = rowRefs.current.slice(0, items.length);
    const tops = rows.map((r) => (r ? r.getBoundingClientRect().top + window.scrollY : 0));
    const heights = rows.map((r) => r?.offsetHeight ?? 0);
    stopEdgeScroll();
    setRevealedId(null);
    update({
      pointerId: e.pointerId,
      from: index,
      over: index,
      startPageY: e.clientY + window.scrollY,
      lastClientY: e.clientY,
      dy: 0,
      tops,
      heights,
    });
    frame.current = requestAnimationFrame(edgeScroll);
  };

  const moveDrag = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (d && d.pointerId === e.pointerId) update(positionAt(d, e.clientY));
  };

  const endDrag = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    stopEdgeScroll();
    update(null);
    if (d && d.over !== d.from) onMove(d.from, d.over);
  };

  const shiftFor = (index: number): number => {
    if (!drag) return 0;
    if (index === drag.from) return drag.dy;
    const size = drag.heights[drag.from];
    if (drag.from < drag.over && index > drag.from && index <= drag.over) return -size;
    if (drag.over < drag.from && index >= drag.over && index < drag.from) return size;
    return 0;
  };

  return (
    <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
      {items.map((item, index) => (
        <ItemRow
          key={item.id}
          rowRef={(el) => {
            rowRefs.current[index] = el;
          }}
          item={item}
          suspect={suspects.has(item.id)}
          open={openId === item.id}
          photoUrl={photoUrl}
          shiftY={shiftFor(index)}
          dragging={drag?.from === index}
          anyDragging={drag !== null}
          canMoveUp={index > 0}
          canMoveDown={index < items.length - 1}
          onToggle={() => onToggle(item.id)}
          onChange={(patch) => onChange(item.id, patch)}
          onRemove={() => onRemove(item.id)}
          revealed={revealedId === item.id}
          onReveal={(on) => setRevealedId((current) => (on ? item.id : current === item.id ? null : current))}
          onMoveBy={(step) => onMove(index, index + step)}
          onDragStart={(e) => startDrag(index, e)}
          onDragMove={moveDrag}
          onDragEnd={endDrag}
        />
      ))}
    </ul>
  );
}

function overIndex(d: Drag, center: number): number {
  let over = d.from;
  for (let i = d.from + 1; i < d.tops.length; i++) {
    if (center >= d.tops[i] + d.heights[i] / 2 - (d.heights[d.from] - d.heights[i]) / 2) over = i;
  }
  for (let i = d.from - 1; i >= 0; i--) {
    if (center <= d.tops[i] + d.heights[i] / 2 + (d.heights[d.from] - d.heights[i]) / 2) over = i;
  }
  return over;
}

function ItemRow({
  rowRef,
  item,
  suspect,
  open,
  photoUrl,
  shiftY,
  dragging,
  anyDragging,
  canMoveUp,
  canMoveDown,
  onToggle,
  onChange,
  onRemove,
  onMoveBy,
  onDragStart,
  onDragMove,
  onDragEnd,
  revealed,
  onReveal,
}: {
  rowRef: (el: HTMLLIElement | null) => void;
  item: ItemLine;
  suspect: boolean;
  open: boolean;
  photoUrl: string;
  shiftY: number;
  dragging: boolean;
  anyDragging: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<ItemLine>) => void;
  onRemove: () => void;
  onMoveBy: (step: number) => void;
  onDragStart: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onDragMove: (e: ReactPointerEvent) => void;
  onDragEnd: (e: ReactPointerEvent) => void;
  revealed: boolean;
  onReveal: (on: boolean) => void;
}) {
  const swipe = useSwipeToDelete({ revealed, onReveal, onDelete: onRemove });
  const slide = `transform ${SWIPE_SETTLE_MS}ms ease, width ${SWIPE_SETTLE_MS}ms ease`;

  return (
    <li
      ref={rowRef}
      data-item-id={item.id}
      className={`relative ${dragging ? "z-10 shadow-lg" : ""}`}
      style={{
        transform: shiftY ? `translateY(${shiftY}px)` : undefined,
        transition: dragging || !anyDragging ? "none" : "transform 150ms ease",
      }}
    >
      <div className="relative overflow-hidden">
        <div
          inert={!revealed}
          className="absolute inset-y-0 right-0 flex justify-end overflow-hidden bg-bad"
          style={{ width: swipe.offset, transition: swipe.dragging ? "none" : slide }}
        >
          <button
            type="button"
            onClick={() => {
              onReveal(false);
              onRemove();
            }}
            className="shrink-0 px-4 font-semibold text-white"
            style={{ width: REVEAL_PX }}
          >
            Delete
          </button>
        </div>
        <div
          {...swipe.handlers}
          className="relative flex touch-pan-y items-stretch bg-surface"
          style={{
            transform: swipe.offset ? `translateX(${-swipe.offset}px)` : undefined,
            transition: swipe.dragging ? "none" : slide,
          }}
        >
          <div className={`flex flex-1 items-stretch ${suspect ? "bg-warn/15" : ""}`}>
            <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-12 flex-1 items-center gap-3 py-2 pl-3 text-left">
              <span className="flex-1">
                <span className={item.name ? "" : "text-muted"}>{item.name || "New item"}</span>
                {item.qty !== 1 && <span className="text-muted"> ×{item.qty}</span>}
                {item.category === "alcohol" && <span className="ml-2 rounded bg-line px-1.5 py-0.5 text-xs text-muted">alcohol</span>}
                {suspect && <span className="ml-2 rounded bg-warn px-1.5 py-0.5 text-xs font-semibold text-black">check</span>}
              </span>
              <span className="tabular-nums">{formatCents(item.lineCents)}</span>
            </button>
            <button
              type="button"
              aria-label={`Move ${item.name || "item"}. Drag, or use the arrow keys.`}
              className="flex w-11 shrink-0 cursor-grab touch-none items-center justify-center text-muted active:cursor-grabbing"
              onPointerDown={onDragStart}
              onPointerMove={onDragMove}
              onPointerUp={onDragEnd}
              onPointerCancel={onDragEnd}
              onLostPointerCapture={onDragEnd}
              data-no-swipe
              onKeyDown={(e) => {
                if (e.key === "ArrowUp" && canMoveUp) {
                  e.preventDefault();
                  onMoveBy(-1);
                } else if (e.key === "ArrowDown" && canMoveDown) {
                  e.preventDefault();
                  onMoveBy(1);
                }
              }}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="currentColor">
                <circle cx="5" cy="3" r="1.5" />
                <circle cx="11" cy="3" r="1.5" />
                <circle cx="5" cy="8" r="1.5" />
                <circle cx="11" cy="8" r="1.5" />
                <circle cx="5" cy="13" r="1.5" />
                <circle cx="11" cy="13" r="1.5" />
              </svg>
            </button>
          </div>
        </div>
      </div>
      {open && (
        <div className={`space-y-3 border-t border-line bg-surface px-3 pb-3 pt-3 ${suspect ? "bg-warn/15" : ""}`}>
          <ReceiptStrip photoUrl={photoUrl} yTop={item.yTop} yBottom={item.yBottom} />
          <input
            aria-label="Item name"
            placeholder="Item name"
            className="h-11 w-full rounded-lg border border-line bg-surface px-3 outline-none"
            value={item.name}
            onChange={(e) => onChange({ name: e.target.value })}
          />
          {item.printed && item.printed !== item.name && (
            <p className="-mt-1 text-sm text-muted">
              On the receipt: <span className="font-mono">{item.printed}</span>
            </p>
          )}
          <div className="flex gap-2">
            <label className="flex items-center gap-2 text-sm text-muted">
              Qty
              <input
                type="number"
                min={1}
                inputMode="numeric"
                className="h-11 w-16 rounded-lg border border-line bg-surface px-2 text-center text-foreground"
                value={item.qty}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isInteger(n) && n >= 1) onChange({ qty: n });
                }}
              />
            </label>
            <MoneyInput label="Line price" cents={item.lineCents} onChange={(c) => onChange({ lineCents: c ?? 0 })} className="flex-1" />
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="Category"
              className="h-11 flex-1 rounded-lg border border-line bg-surface px-2"
              value={item.category}
              onChange={(e) => onChange({ category: e.target.value as Category })}
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <button type="button" onClick={onRemove} className="h-11 rounded-lg border border-bad px-4 text-bad">
              Delete
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function useSwipeToDelete({ revealed, onReveal, onDelete }: { revealed: boolean; onReveal: (on: boolean) => void; onDelete: () => void }) {
  const [dragX, setDragX] = useState<number | null>(null);
  const [deletingX, setDeletingX] = useState<number | null>(null);
  const liveX = useRef(0);
  const latestOnDelete = useRef(onDelete);
  const timer = useRef<number | null>(null);
  const gesture = useRef<{ pointerId: number; x: number; y: number; width: number; base: number; mode: "undecided" | "swipe" | "scroll" } | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => {
    latestOnDelete.current = onDelete;
  });

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  const dragTo = (x: number) => {
    liveX.current = x;
    setDragX(x);
  };

  const release = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gesture.current = null;
    if (g.mode !== "swipe") return;
    suppressClick.current = true;
    setDragX(null);
    const x = liveX.current;
    if (!cancelled && x > g.width * SWIPE_DELETE_FRACTION) {
      setDeletingX(g.width);
      onReveal(false);
      timer.current = window.setTimeout(() => {
        timer.current = null;
        setDeletingX(null);
        latestOnDelete.current();
      }, SWIPE_SETTLE_MS);
    } else onReveal(!cancelled && x > REVEAL_PX / 2);
  };

  const handlers = {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      suppressClick.current = false;
      if (gesture.current || deletingX !== null || !e.isPrimary) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (e.clientX < SCREEN_EDGE_GUARD_PX || e.clientX > window.innerWidth - SCREEN_EDGE_GUARD_PX) return;
      if ((e.target as HTMLElement).closest("[data-no-swipe]")) return;
      gesture.current = {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        width: e.currentTarget.offsetWidth,
        base: revealed ? REVEAL_PX : 0,
        mode: "undecided",
      };
    },
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
      const g = gesture.current;
      if (!g || g.pointerId !== e.pointerId || g.mode === "scroll") return;
      const moveX = g.x - e.clientX;
      const moveY = e.clientY - g.y;
      if (g.mode === "undecided") {
        if (Math.abs(moveY) > DIRECTION_LOCK_PX && Math.abs(moveY) > Math.abs(moveX)) {
          g.mode = "scroll";
          return;
        }
        const leftward = moveX > DIRECTION_LOCK_PX;
        const closing = g.base > 0 && moveX < -DIRECTION_LOCK_PX;
        if (!(leftward || closing) || Math.abs(moveX) <= Math.abs(moveY)) return;
        g.mode = "swipe";
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {}
      }
      dragTo(Math.max(0, g.base + moveX));
    },
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => release(e, false),
    onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => release(e, true),
    onClickCapture: (e: React.MouseEvent) => {
      if (!suppressClick.current && !revealed) return;
      suppressClick.current = false;
      e.preventDefault();
      e.stopPropagation();
      if (revealed) onReveal(false);
    },
  };

  const offset = dragX ?? deletingX ?? (revealed ? REVEAL_PX : 0);
  return { offset, dragging: dragX !== null, handlers };
}
