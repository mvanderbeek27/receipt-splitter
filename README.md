# Receipt Splitter

Snap a photo of a receipt and split it with your roommates. Everyone claims their own items from their phone, and the app works out each person's share, tax and tip included.

![Split app preview: a receipt torn into two halves on a blue square](web/src/app/opengraph-image.png)

Project page: [maxwell-vanderbeek.me/projects/receipt-splitter](https://maxwell-vanderbeek.me/projects/receipt-splitter/)

Live at https://split.maxwell-vanderbeek.me. It sits behind a household passcode, so you can't open it without one. The steps below run the whole app locally in demo mode.

## What it does

- Scan a receipt with an in-app camera (torch on) or upload a photo. The photo is cropped to the paper.
- Claude reads the items, quantities, prices, discounts, subtotal, taxes, tip, fees and total.
- The app checks the math. If the numbers don't add up it asks Claude once more, and flags the suspect lines if they still don't.
- The payer reviews and edits everything. Tapping a line shows that part of the photo. Items can be swiped to delete and dragged to reorder.
- The bill gets a 4-letter share code. Roommates join by code or link, with no install.
- Everyone taps their own items. Several people on one item splits it, and quantity items (4 of 12 wings) use a +/- counter.
- The payer closes the bill. Each person gets a card with their items and total, plus a Venmo button with the amount and note filled in.
- A birthday button spreads one person's share over everyone else.

## How it works

- `web/` is a Next.js app (App Router, TypeScript). Pages: `/` (home and review), `/b/[id]` (a bill), `/j/[code]` (join by code).
- `POST /api/scan` takes the photo and calls `scanReceipt` in `web/src/lib/scan.ts`. That sends the image to `claude-haiku-5-5` through the Anthropic SDK with a zod schema as the structured output.
- `web/src/lib/validate.ts` checks that items, discounts, taxes, tip and total agree. On a mismatch, `scan.ts` re-asks once with the specific problems and keeps the better read.
- `web/src/lib/split.ts` does the money math in whole cents. Tax and tip are split in proportion to each person's items, and largest-remainder rounding makes shares add up exactly to the total.
- Bills, items, claims and photos live in Postgres (`web/db/schema.sql`), reached through the `postgres` driver. Clients poll every few seconds instead of using websockets.
- There are no accounts. A single household passcode is checked by `web/src/proxy.ts` on every `/api` route, via a cookie set by `/api/unlock`.
- Demo mode: with `RECEIPT_DEMO=1`, the scan route skips the API and returns a canned read of `web/public/sample-receipt.png`. No key needed.

## Stack

Next.js 16, React 19, TypeScript, Tailwind CSS 4, Postgres (Neon in production), Anthropic TypeScript SDK, zod, Vitest. Deployed on Vercel.

## Run it locally

You need Node.js and a Postgres database. Docker is an easy way to get one:

```bash
docker run -d --name receipt-db -e POSTGRES_PASSWORD=receipt -p 5434:5432 postgres
docker exec receipt-db createdb -U postgres receipt
docker exec receipt-db createdb -U postgres receipt_test
```

Then:

```bash
cd web
npm install
```

Create `web/.env.local` with:

```
RECEIPT_DEMO=1
DATABASE_URL=postgres://postgres:receipt@127.0.0.1:5434/receipt
```

Create the tables and start the app:

```bash
npm run db:setup
npm run dev
```

Open http://localhost:3000. Scanning returns the sample receipt in demo mode.

To read real receipts, remove `RECEIPT_DEMO` and set `ANTHROPIC_API_KEY`. `HOUSE_PASSCODE` sets the passcode. When it is unset, the app skips the passcode outside production. In production it refuses every request. `DEPLOY.md` walks through the Vercel and Neon setup.

## Tests

```bash
cd web
DATABASE_URL=postgres://postgres:receipt@127.0.0.1:5434/receipt_test node scripts/db-setup.mjs
npm test
```

The tests include unit tests for the split math, receipt validation and photo cropping, plus API tests that need a Postgres database named `receipt_test`. The suite refuses to run against any other database. By default it connects to `127.0.0.1:5434`; set `TEST_DATABASE_URL` to use another.

## About

Built solo by Max Vanderbeek for splitting bills with his own roommates. `PLAN.md` has the design decisions and `DEPLOY.md` has the deploy steps.
