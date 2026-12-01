"use client";

import { useState } from "react";
import { centsToInput, parseDollars } from "@/lib/money";

/** A dollar amount box that stores cents. Commits on blur; a bad entry turns red and isn't saved. */
export function MoneyInput({
  cents,
  onChange,
  label,
  allowNegative = false,
  className = "",
}: {
  cents: number | null;
  onChange: (cents: number | null) => void;
  label: string;
  allowNegative?: boolean;
  className?: string;
}) {
  const [text, setText] = useState(cents === null ? "" : centsToInput(cents));
  const [bad, setBad] = useState(false);
  const [lastCents, setLastCents] = useState(cents);

  // Follow outside changes (another field adjusting this one) while not mid-typing a bad value.
  if (cents !== lastCents) {
    setLastCents(cents);
    setText(cents === null ? "" : centsToInput(cents));
    setBad(false);
  }

  function commit() {
    if (text.trim() === "") {
      setBad(false);
      setLastCents(null);
      onChange(null);
      return;
    }
    const parsed = parseDollars(text);
    if (parsed === null || (!allowNegative && parsed < 0)) {
      setBad(true);
      return;
    }
    setBad(false);
    setText(centsToInput(parsed));
    setLastCents(parsed);
    onChange(parsed);
  }

  return (
    <div className={`flex items-center rounded-lg border bg-surface px-2 ${bad ? "border-bad" : "border-line"} ${className}`}>
      <span className="text-muted">$</span>
      <input
        aria-label={label}
        aria-invalid={bad}
        inputMode="decimal"
        className="h-11 w-full min-w-0 bg-transparent px-1 text-right tabular-nums outline-none"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
    </div>
  );
}
