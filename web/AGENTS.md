# My Personal Space — agent notes

This is a **personal hub**. Features are modules. Do not start a new Vite/TanStack app when the user wants another tracker (fasting, habits, gym, …). Add a module here.

Read `src/modules/types.ts` and `src/modules/registry.ts` before writing code.

## Adding a module (the whole job)

1. Copy `src/modules/_template/` to `src/modules/<id>/`.
   - `<id>` is the URL: `fasting` → `/fasting`.
   - Lowercase, hyphenated. Not `login` or `api`.
2. Rename the template types, store, and exports.
3. Set `blobPath` to `<id>/data.json` and `blobPrefix` to `<id>/` (Postgres document keys).
4. Build `page.tsx` (and an optional home `widget.tsx`).
5. Open **`src/modules/registry.ts`** and append the module to `modules`.
6. Stop. Do **not** add files under `src/routes/` — `/<id>` and `/<id>/…` are already routed by `src/routes/_hub/$module.tsx`, `src/routes/_hub/$module/index.tsx`, and `src/routes/_hub/$module/$.tsx`.

`segments` on the page is the path after `/<id>`. `/fasting/history` → `["history"]`.

## Persistence

Use `createModuleStore` from `src/lib/module-store.ts`. Every module owns one JSON document in Postgres (`documents.pathname`):

| Module  | Path                 | Notes                                                        |
| ------- | -------------------- | ------------------------------------------------------------ |
| spend   | `spend/data.json`    | Also reads legacy `finance-app:app-data`                     |
| spend   | `spend/summary.json` | Daily lifetime summary; `life:spend-summary-v1`            |
| spend   | `spend/logs.json`    | Append-only action log; `life:spend-logs-v1`. Never deleted. |
| savings | `state/planner.json` | Old calc envelope `{ updatedAt, settings }`                  |
| (new)   | `<id>/data.json`     | Envelope `{ updatedAt, data }`                               |

- Never write outside your `blobPrefix`.
- localStorage is cache only. If cloud and local differ, ask which copy to keep.
- Exception: Korean sentence practice is a local scratch sheet at
  `life:korean-practice-v1`. Keep prompts and answers out of cloud documents and
  Pusher sync. Korean weekly grades still use `korean/data.json`.
- Exception: the heater schedule playground is local only at
  `life:heater-playground-v1`. Keep its sample and saved experiments out of
  `status/data.json`, Pusher sync, and the shared heater indicator.
- Shared helpers: `loadJsonBlob` / `saveJsonBlob` in `src/lib/blob.functions.ts` (Supabase via Drizzle).
- Savings keeps its own planner store so existing calc data still loads.
- Compute stays on Vercel / the browser. Postgres is storage only — no Edge Functions.

## Talking to savings

Spend and savings stay separate. Cycle savings and legacy self-tax rows in Spend do
**not** bump the compound planner — deposits are logged by hand in Savings.

If another module should add money to savings, call:

```ts
import {
  applySpendTransfer,
  removeSpendTransfer,
} from "@/modules/savings/lib/bridge";
```

Do not import `setPlannerSettings` from other modules.

## UI

- Hub chrome (nav, theme, login) lives in `src/components/shell/`.
- Use shadcn/ui for new and replacement UI. Reuse `src/components/ui/` and use
  the `radix-nova` preset in `components.json` for new shadcn components. Keep
  Radix for established primitives and use Base UI for new interactions where
  it fills a gap. Use one primitive implementation per interaction.
  [shadcn/ui](https://ui.shadcn.com) · [Radix](https://www.radix-ui.com) · [Base UI](https://base-ui.com)
- Consult pick-ui-library when selecting a library for a new UI interaction.
  Use cmdk for command palettes, Sonner for transient action feedback, and
  NumberFlow for display-only number transitions. Keep validation, errors
  requiring action, and sync status visible in context. Preserve number
  formatting and reduced-motion behavior.
  [pick-ui-library](https://github.com/emilkowalski/skills/tree/main/skills/pick-ui-library) · [cmdk](https://cmdk.paco.me) · [Sonner](https://sonner.emilkowal.ski) · [NumberFlow](https://number-flow.barvian.me)
- Use a shadcn/Radix sheet for a simple panel and consider Base UI Drawer for
  gesture-driven sheets. Vaul's maintainer describes it as unmaintained.
  Use it as a drawer reference and check its status before adopting it.
  [Base UI Drawer](https://base-ui.com/react/components/drawer) · [Vaul](https://vaul.emilkowal.ski) · [Vaul maintenance status](https://github.com/emilkowalski/vaul)
- Consult component catalogs when an interaction or visual pattern needs a
  reference. Review the selected component's source, license, and dependencies.
  Adapt it to Life's tokens, keyboard behavior, and reduced-motion settings.
  Add dependencies with the feature that uses them.
  [Beautiful UI](https://beautiful-ui.dev) · [RareUI](https://rareui.in) · [Magic UI](https://magicui.design) · [Aceternity UI](https://ui.aceternity.com) · [21st.dev](https://21st.dev)
- Check light and dark themes, narrow layouts, keyboard and touch, and SSR
  hydration for changed interactions. [UI backlog](../todo.md)
- Spend still uses its own CSS under `.spend-module`. New modules should use Tailwind like savings.
- Home cards come from `module.Widget`. Keep widgets small and read-only.
- Use `<Link>` from `@tanstack/react-router`. Never interpolate params into `to`.

## Auth / deploy

- Follow the root `AGENTS.md` Pusher rule for cross-platform changes. Web edits
  save after a short debounce; remote document events refresh only affected stores.
  Startup/resume and successful subscriptions recover missed events. Avoid routine polling.

- One Vercel project. `APP_PASSWORD` gates the whole hub.
- `DATABASE_URL` is the Supabase Postgres URI (transaction pooler is fine). `SMS_SECRET` gates `POST /api` (MacroDroid bank and electricity SMS) via header `x-sms-secret` — not the session cookie. Electricity replies from `137004` require the original receive timestamp and an explicitly linked monthly MNT bill; see `docs/electricity-sms-macrodroid.md`.
- `MOBILE_SECRET` gates `GET /api/kotlin` via header `x-mobile-secret`. That route returns spend + savings plus calculated dashboard fields and the append-only action log (`actionLog`). Send `x-timezone` (IANA, e.g. `Asia/Ulaanbaatar`) so “today” matches the phone. New expenses trigger Pusher (`spend` / `expense-added`) when `PUSHER_*` is set. Pusher events omit the log (too large); the phone keeps the last GET copy until the next full snapshot.
- Vercel Cron calls `GET /api/cj` once daily using `web/vercel.json`: `0 0 * * *` UTC is 08:00 Asia/Ulaanbaatar. Hobby may invoke anywhere from 08:00–08:59; the handler accepts that full hour. Set Production `CRON_SECRET` for Vercel's `Authorization: Bearer` header. Legacy `x-cron-secret`/`X_CRON_SECRET` support remains; if set, `X_CRON_SECRET` must equal `CRON_SECRET`. Disable the old external-server cron during cutover; keep one active scheduler. See `docs/morning-cron-rollout.md`. The handler refreshes TDB FX rates and writes `spend/summary.json`. The summary/achievements page reads that document instead of recomputing. Each run also appends to `spend/logs.json` (the Logs page next to Summary).
- Bank SMS credits and debits also persist in `spend/data.json` as `bankTransactions`, independently of spending tracking and cycle resets. `dailyBalances` caches bank-reported balances; the morning cron records yesterday, carrying the last observation when there was no SMS. Lookback reads these records without replaying archived expenses. Keep receipts immutable, retain cents, and exclude income from spending. Transactions lives at `/spend/transactions`; `/spend/expenses` remains a bookmark alias. Full mobile snapshots include `spend.transactions`; compact Pusher expense events omit history.
- Session cookie: `life_session`.
- Auth runs in `src/routes/_hub.tsx` (`beforeLoad`) and on storage server functions via `authMiddleware`.
- Server-only work belongs in `createServerFn` (see `src/lib/auth.functions.ts` and `src/lib/blob.functions.ts`), except raw HTTP routes under `src/routes/api/`.

## Do not

- Create a fourth deploy for a new personal tracker.
- Merge module JSON into one document.
- Add `"use server"` / `"use client"` — this is TanStack Start, not Next.js.
