# My Personal Space

Personal hub for daily spending and compound savings. One Vercel deploy, one password, one Postgres store. Built so the next thing (fasting, habits, …) is a module, not a new app.

## What’s here

| Route | Module | Was |
|-------|--------|-----|
| `/` | Home cards | — |
| `/spend` | Daily cash, survival, loans, self-tax | `finance-app` (Spendly) |
| `/savings` | Compound ₮ account + retirement planner | `calc` (MNT Compound) |

Spend and savings stay separate. Cycle “send to savings” / self-tax rows in Spend do not bump the compound planner — add deposits in Savings by hand.

## Run

```bash
npm install
cp .env.example .env   # or edit .env
# APP_PASSWORD=...
# DATABASE_URL=postgresql://...   # Supabase pooler URI
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

```bash
npm run build   # Vite + Nitro
npm start       # node .output/server/index.mjs
```

Tables are created automatically on first connect (`documents` + `files`). Schema SQL also lives in `drizzle/0000_init.sql`.

If Vercel Blob still has the old JSON and is readable:

```bash
npm run migrate:blob           # copy into Supabase
npm run migrate:blob:delete    # copy, then delete Blob objects
```

If Blob is blocked (quota), open the hub once on a browser that still has the localStorage cache — empty cloud + local data is pushed to Postgres automatically.

## Environment

| Variable | Purpose |
|----------|---------|
| `APP_PASSWORD` | Hub unlock. Empty = open access. |
| `DATABASE_URL` | Supabase Postgres. Without it, each module caches in localStorage. Compute stays on Vercel / the browser — no Supabase Edge Functions. |
| `SMS_SECRET` | Shared secret for `POST /api` (MacroDroid bank SMS). Header `x-sms-secret`. |
| `MOBILE_SECRET` | Shared secret for `GET /api/kotlin`. Header `x-mobile-secret`. |
| `X_CRON_SECRET` | Shared secret for `GET /api/cj` (nightly summary). Header `x-cron-secret`. On Vercel, also set `CRON_SECRET` to the same value. |
| `PUSHER_APP_ID` | Pusher app id. New expenses publish `expense-added` on channel `spend`. |
| `PUSHER_KEY` | Pusher key (public — the Kotlin app uses this to subscribe). |
| `PUSHER_SECRET` | Pusher secret (server only). |
| `PUSHER_CLUSTER` | Pusher cluster, e.g. `ap4`. |
| `BLOB_READ_WRITE_TOKEN` | Only for `npm run migrate:blob`. Not used by the app. |

Spend data is `spend/data.json` (localStorage `life:spend-v1`). Lifetime summary/achievements are `spend/summary.json` (localStorage `life:spend-summary-v1`, written nightly then resynced like spend). Action logs are `spend/logs.json` (localStorage `life:spend-logs-v1`, append-only — new cycles and Clear all data do not remove them). Planner data is `state/planner.json`.

`GET /api/cj` recomputes lifetime summary + achievements and stores them in `spend/summary.json`. Requires header `x-cron-secret: $X_CRON_SECRET` (or `Authorization: Bearer $X_CRON_SECRET`). Rejects requests outside 00:00–00:10 Asia/Ulaanbaatar. Vercel Cron hits this path at 00:02 Mongolia time (`2 16 * * *` UTC). The `/spend/summary` page reads the cached document instead of calculating on each visit.

`GET /api/kotlin` returns spend + savings plus the dashboard calculations (leftover, survival, pace, foresee, loans, …) and the append-only action log (`actionLog`). Send `x-mobile-secret: $MOBILE_SECRET`. Send `x-timezone` (IANA id, e.g. `Asia/Ulaanbaatar`) so “today” rolls over at local midnight; default is `Asia/Ulaanbaatar`. The JSON includes `realtime.key`, `realtime.cluster`, `realtime.channel` (`spend`), and `realtime.event` (`expense-added`). Pusher `expense-added` events omit the log so they stay under the 10KB cap; the Android app keeps the last GET copy until the next snapshot.

The Vercel project used to be Next.js. Nitro detects Vercel during `vite build` on their CI (`VERCEL=1`). If the dashboard still has Framework Preset = Next.js, switch it to Other so it does not look for `next`.

Add `DATABASE_URL` on Vercel (Project → Settings → Environment Variables) and redeploy.

## Add another module

See `AGENTS.md` and `src/modules/_template/`. Short version: copy the template, register it in `src/modules/registry.ts`, done.

## Stack

- TanStack Start (Router + server functions) + TypeScript
- Vite + Nitro
- Tailwind + existing savings UI primitives
- Supabase Postgres via Drizzle (`documents` JSON + `files` bytea)
- Password cookie gate
