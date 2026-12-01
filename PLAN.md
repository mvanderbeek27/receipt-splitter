# Receipt Splitter: build plan

A private bill splitter for me and my roommates. It isn't for sale and doesn't need to scale.

## What it does

1. Whoever paid scans the receipt.
2. Claude Haiku 5.5 reads the photo and returns the items, quantities, prices, discounts, subtotal, each tax, tip, service charges and total as JSON.
3. Code checks the math. If it doesn't add up, the app asks Haiku once more; if it still doesn't, it marks the suspect lines.
4. The payer reviews and edits everything: items, tax, tip, discounts. Tapping a line shows that part of the photo.
5. The bill gets a 4-letter share code (Tab-style). Roommates join by typing the code or opening the link; no install needed.
6. Everyone taps their own items, live. Several people tapping one item splits it. Quantity items (4 of 12 wings) use a +/- counter. "Split with everyone" covers shared plates and household items.
7. The payer can assign items for someone who isn't there, and can use the birthday button to spread one person's share over the others.
8. The payer closes the bill. Each person gets a clean card with their items and total, plus a Venmo button with the amount and note filled in.

## Decisions

- **Settling: pay per bill.** No running balance. Each closed bill has its own Venmo payment per person.
- **Sharing works like Tab:** a share code at the top of the bill, live sync, everyone claims their own items, and only the payer edits money settings. Unlike Tab, joining needs no app install, and the breakdown is a per-person card instead of hard-to-read text.
- **No accounts.** A fixed roommate list; each phone picks "I'm ___" once and remembers it. Everyone can edit; every change records who made it.
- **One household passcode** protects the site, because scans cost money and the site is public. The 4-letter code is fine only because of this. A phone types it once; `/api/unlock` stores it in a year-long httpOnly cookie, and `src/proxy.ts` checks that cookie on every `/api` route (a cookie, not a header, so `<img>` photo requests pass too).
- **Refresh every few seconds** instead of websockets. Plenty for 3-4 people.
- **Money in whole cents.** Tax and tip split in proportion to each person's items. The payer picks how much alcohol counts toward the tip (same as food, half, or none); the tip total never changes, only who carries it. A birthday person's share is spread evenly over everyone else in the bill, payer included. Anything unclaimed when the payer closes the bill counts as the payer's. Rounding uses largest-remainder so shares add up exactly to the total.

## Stack

- Next.js (TypeScript) on Vercel's free tier, at the free `<name>.vercel.app` address. No custom domain. Server routes: scan, save bill, save claims, close bill.
- Database: Neon Postgres (free), added through the Vercel Marketplace so its connection settings land in the project automatically. Reached only from the server. Not Supabase: its free plan allows only 2 active projects (ScheduleBuild's staging and production already use them) and pauses projects after a week without use, which a bill splitter used every week or two would hit.
- Receipt photos: stored in Postgres (`bytea`) after the phone shrinks them to about 1600px (~200-400 KB). A few bills a week stays far under Neon's free 0.5 GB, and it saves a second service.
- Anthropic TypeScript SDK, model `claude-haiku-5-5`, structured outputs (`output_config.format`). The API key lives only in Vercel's environment variables.

## Data

```
roommates     id, name, venmo_handle
bills         id, code (4 letters), payer_id, status (open/closed), merchant, date,
              tax lines, tip, tip_rate_alcohol, discounts, service charges, total, photo_path
items         id, bill_id, name, qty, unit_cents, line_cents, category, y_top, y_bottom
claims        id, item_id, roommate_id, units or fraction, created_by
```

Totals are always computed from these tables, never stored, so a late price fix updates everyone.

## Build order

1. Scan, math check and review screen (testable alone with real receipts)
2. Share code, joining and live claiming
3. Close bill, per-person cards, Venmo links, birthday button
4. Tests for the money math, error states, and trying it with real receipts

## Open question

Mostly grocery and household receipts, or restaurant bills? Groceries put weight on long receipts and "split with everyone"; restaurants on tip handling.
