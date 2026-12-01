# Deploying to Vercel

One-time setup. Everything happens in your own Vercel and Anthropic accounts. Steps 1 and 6 upload the code to Vercel. The rest is clicking in dashboards.

The app reads four environment variables:

| Variable | Where it comes from | Needed for |
|---|---|---|
| `DATABASE_URL` | Neon sets it when you connect the database (step 2) | everything |
| `HOUSE_PASSCODE` | you choose it (step 4) | without it, production refuses every request |
| `ANTHROPIC_API_KEY` | Anthropic Console (step 3) | reading receipts |
| `RECEIPT_DEMO` | leave it unset in Vercel | only for local testing without a key |

## 1. Create the Vercel project

From `web/`:

```bash
npx vercel link
```

Log in when asked. Answer "no" to linking an existing project, so it creates a new one (name it e.g. `receipt-split`). Keep the defaults for framework (Next.js) and directory (`./`). This creates `web/.vercel/`, which is gitignored.

## 2. Add Neon Postgres (Vercel Marketplace)

1. Open the new project at vercel.com, then the **Storage** tab.
2. **Create Database**, pick **Neon**, then **Continue**.
3. Choose the **Free** plan and a region close to you (e.g. Washington D.C. `iad1`, the same region Vercel runs functions in by default).
4. Name it (e.g. `receipt-db`), **Create**.
5. On the "Connect project" screen, keep all environments (Development, Preview, Production) ticked and **Connect**.

That adds `DATABASE_URL` (and a few `PG*` variables the app ignores) to the project. Neon's free tier is plenty for a household: 0.5 GB of storage, and it sleeps when nobody is using it (the first request after a while takes a second longer).

## 3. Create the Anthropic API key

1. Go to console.anthropic.com, then **Settings → Billing**, and add some credit ($5 lasts a long time: one receipt read by Haiku costs well under a cent).
2. **Settings → Limits**: set a monthly spend limit (e.g. $5) so a bug can't run up a bill.
3. **API Keys → Create Key**, name it `receipt-split`. Copy it once; it isn't shown again.

## 4. Set the secrets in Vercel

Project → **Settings → Environment Variables**. Add each one with **Production** and **Preview** ticked:

- `ANTHROPIC_API_KEY`: paste the key from step 3. Mark it **Sensitive**.
- `HOUSE_PASSCODE`: something you can tell your roommates out loud, e.g. three random words. Anyone with the passcode can see and edit bills, so don't reuse a real password.

Don't add `RECEIPT_DEMO`.

## 5. Create the tables in Neon

From `web/`, pull the production variables into a throwaway file, apply the schema, then delete the file:

```bash
npx vercel env pull .env.neon --environment=production
```

```bash
node --env-file=.env.neon scripts/db-setup.mjs
```

```bash
rm .env.neon
```

It prints `schema applied`. It is safe to run again after a schema change.

## 6. Deploy

```bash
npx vercel --prod
```

It prints the production URL (the app's own address is `https://split.maxwell-vanderbeek.me`). Redeploy the same way after code changes. Environment variable changes also need a redeploy.

## Custom domain

The app is at `https://split.maxwell-vanderbeek.me` (bought on Vercel, so Vercel runs its DNS). To add another subdomain for a project: that project → **Settings → Domains → Add Domain**. Nothing to do at a registrar. A brand-new domain can wait on "nameservers" for a while after purchase; that clears by itself.

The campus Wi-Fi blocks every `*.vercel.app` address, which is why the app has its own domain.

## 7. First use

1. Open the URL on your phone, enter the passcode, add yourself with your Venmo username.
2. Share → **Add to Home Screen** so it opens like an app.
3. Send roommates the URL and the passcode. Each one enters it once on their phone and adds themselves.

Give roommates the production URL only: Vercel puts its own login in front of preview URLs.

## If something's wrong

- Every screen asks for the passcode again, or says it's wrong: check `HOUSE_PASSCODE` in Vercel and redeploy.
- "Something went wrong" everywhere: the tables are probably missing. Do step 5.
- Scanning fails: check `ANTHROPIC_API_KEY` and the Anthropic credit balance. Vercel → project → **Logs** shows the error.
