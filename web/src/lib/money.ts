// All money in the app is whole cents (integers). Dollars only exist at the edges:
// what the model returns, and what people type or see.

/** Convert a dollar amount from the model (e.g. 12.5) to cents, rounding away float noise. */
export function dollarsToCents(dollars: number): number {
  // Anything past $10M is a misread, not a receipt.
  if (!Number.isFinite(dollars) || Math.abs(dollars) > 10_000_000) return 0;
  return Math.round(dollars * 100);
}

/**
 * Parse what someone typed ("12.50", "$12.5", "1,234.00", "-3") into cents.
 * Returns null when it isn't a number.
 */
export function parseDollars(text: string): number | null {
  const cleaned = text.replace(/[$,\s]/g, "");
  if (!/^-?\d{0,7}\.?\d{0,2}$/.test(cleaned) || cleaned === "" || cleaned === "-" || cleaned === ".") {
    return null;
  }
  return Math.round(Number(cleaned) * 100);
}

/** 1234 -> "$12.34", -50 -> "-$0.50" */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100).toLocaleString("en-US")}.${String(abs % 100).padStart(2, "0")}`;
}

/** 1234 -> "12.34", for filling an input box. */
export function centsToInput(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function sumCents(values: number[]): number {
  return values.reduce((total, v) => total + v, 0);
}
