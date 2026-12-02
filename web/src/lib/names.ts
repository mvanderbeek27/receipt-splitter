import "server-only";
import { sql } from "./db";
import type { Receipt } from "./receipt";

export function storeKey(merchant: string): string {
  const words = merchant.toLowerCase().replace(/[^a-z\s]/g, "").split(/\s+/).filter(Boolean);
  return (words[0] === "the" ? words[1] : words[0]) ?? "";
}

export function printedKey(printed: string): string {
  return printed.toLowerCase().replace(/[^a-z0-9%]+/g, " ").trim();
}

export async function applyLearnedNames(receipt: Receipt): Promise<Receipt> {
  const keys = [...new Set(receipt.items.flatMap((i) => (i.printed ? [printedKey(i.printed)] : [])).filter(Boolean))];
  if (keys.length === 0) return receipt;

  const rows = await sql<{ store: string; printed: string; name: string }[]>`
    select store, printed, name from item_names where printed = any(${keys})`;
  if (rows.length === 0) return receipt;

  const store = storeKey(receipt.merchant);
  const atStore = new Map<string, string>();
  const anywhere = new Map<string, Set<string>>();
  for (const row of rows) {
    if (store && row.store === store) atStore.set(row.printed, row.name);
    const names = anywhere.get(row.printed) ?? new Set<string>();
    names.add(row.name);
    anywhere.set(row.printed, names);
  }

  const learnedName = (key: string): string | undefined => {
    const exact = atStore.get(key);
    if (exact) return exact;
    const names = anywhere.get(key);
    return names?.size === 1 ? [...names][0] : undefined;
  };

  return {
    ...receipt,
    items: receipt.items.map((item) => {
      const name = item.printed ? learnedName(printedKey(item.printed)) : undefined;
      return name ? { ...item, name, suggested: name } : item;
    }),
  };
}

export async function learnNames(receipt: Receipt): Promise<void> {
  const store = storeKey(receipt.merchant);
  const edits = new Map<string, string>();
  for (const item of receipt.items) {
    const name = item.name.trim();
    if (!item.printed || item.suggested === undefined || !name || name === item.suggested.trim()) continue;
    const key = printedKey(item.printed);
    if (key) edits.set(key, name);
  }
  if (edits.size === 0) return;
  const rows = [...edits].map(([printed, name]) => ({ store, printed, name }));
  await sql`
    insert into item_names ${sql(rows, "store", "printed", "name")}
    on conflict (store, printed) do update set name = excluded.name, updated_at = now()`;
}

export async function learnNamesQuietly(receipt: Receipt): Promise<void> {
  try {
    await learnNames(receipt);
  } catch (error) {
    console.warn("couldn't save learned item names", error);
  }
}
