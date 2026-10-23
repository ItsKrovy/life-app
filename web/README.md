# Life 02

A redesigned edition of the existing Life web hub, built on the same TanStack Start app, module routes, authentication, APIs, and document storage. The retired `life/` version has been removed; this is the active web app.

## Run

```bash
cd web
npm ci
npm run dev -- --port 3002
```

Local preview: http://localhost:3002. Dependencies have already been prepared in this workspace.

Configure your account and data in the gitignored `web/.env`; see `.env.example`. The retired app’s local environment was preserved in `.env.legacy-backup` without overwriting the active configuration. Without database configuration, the app works with the existing offline/local storage behavior. No demo records are bundled. Browser checks use disposable local fixtures.

For production, switch the existing Vercel project's root directory to `web` when ready and keep the existing environment variables. Existing document keys and stored user data are preserved.

Daily maintenance uses `web/vercel.json` to call `/api/cj` at `0 0 * * *` UTC,
which is the 08:00–08:59 Asia/Ulaanbaatar hour on Vercel Hobby. Set Production
`CRON_SECRET` to the existing `X_CRON_SECRET` value (keep both equal if retained),
disable the old cron-job.org job, and deploy to production to activate it.
See [morning cron rollout](docs/morning-cron-rollout.md) for cutover and verification.

## Design

Warm ivory canvas, forest-green actions and balance card, sage supporting surfaces, and a deep green dark theme. Desktop navigation uses a sidebar; phones use bottom navigation. The dashboard gives money values visible labels, a balance overview, daily budget status, a 7/14-day spending chart, and recent transactions. Savings and Bills share the same surfaces and controls.

Amber means an action is due. Red means overdue bills, a shortfall, or overspending. Healthy status uses green. Warnings include explanatory text and icons. Keyboard focus, screen-reader labels, reduced motion, and browser zoom are supported.

## Two todo features

- **Monthly interest:** at the top of Spending (also Home), enter actual credited interest. Outstanding months remain until recorded, including months when the app was closed. Enrollment starts with the first month using v2; no historical obligations are invented before that month. Zero interest is allowed.
- **Monthly self-tax:** a reminder appears only after a new cycle is recorded and suggests that cycle's self-tax, with no extra percentage of the balance. Cycles with no self-tax have no transfer reminder. A credited bank SMS whose remarks contain case-sensitive `GOOGLE` starts that cycle automatically; the configured payday alone does not show the reminder. Enter the amount actually transferred. Cycles within seven days of payday use a stable payday-based receipt identity; other cycles get their own identity.

Each completion is one persistent Savings ledger entry. A self-tax confirmation also clears the pot carried into that cycle and records one transfer outside spending totals. A bank SMS containing `saving` or `savings` is recorded as a transfer and joined to the confirmation in either arrival order. The receipt retains the Spend operation so reload and reconnect can finish a partial save without another deposit. New purchases build the next cycle's pot. The Expenses tab has no separate Sent action. New-cycle setup asks about pending loans; self-tax is confirmed in the monthly reminder after setup. All reminder amounts are MNT, the Savings account currency.

`MONPAPOS` debits are recorded as loan payments. Savings, self-tax, and loan payments do not use daily spending limits or accrue self-tax; bank cash and the remaining daily allowance still follow the actual bank balance. Matching old Sent + savings SMS duplicates are joined conservatively when there is one row on each side with the same amount and date.

The Savings planner owns reminder enrollment and receipts in `state/planner.json`. The existing store writes a local cache immediately and syncs to the cloud when configured. Duplicate submissions and concurrent confirmations of the same period merge into one ledger entry and one balance contribution. Unpaid reminders have no dismiss action.

## Validation

```bash
npm run typecheck
npm test
npm run build
```

The suite includes eight new reminder scenarios for month/payday boundaries, missed periods, leap years, early cycles, validation, reloads, and concurrent device merges. One inherited archive-test expectation was corrected: 2,400,000 minus 240,000 savings (10%) and 3,000 self-tax is 2,157,000.

Browser verification covers reminder submission and reload, actual Savings totals, chart period selection, light/dark mode, six app routes, and 390/768/1440px layouts. Live database writes and production deployment are not part of local verification.

Set `VITE_ROUTER_DEVTOOLS=true` to show router developer tools during development.

## Finance and Status

Primary navigation groups Spend, Saving, and Bill under Finance. Home displays
one combined Finance overview. Existing `/spend`, `/savings`, and `/subscriptions`
links and their separate documents remain supported.

Status → Electric heater schedule accepts arbitrary daily ON/OFF ranges (including
overnight ranges) in Asia/Ulaanbaatar, or an anchored repeating ON/OFF cycle.
The repeat defaults are 30 minutes ON and 150 minutes OFF. Configure actual timer
times before using the status. This predicts the mechanical timer; it does not
control or sense heater power. The top bar and Android notifications use the same
saved schedule from `status/data.json`.
The Status page totals today's scheduled ON and OFF time and lists each run and
gap in Ulaanbaatar time. Overlaps count once; overnight runs split at midnight.
Repeating cycles are clipped to the current day, including their first start day.

Deploy the coordinator with the expanded document allowlist before the web API.
New status documents initialize with a conditional empty head; finance migration
safeguards are unchanged. Install the matching Android release for notifications.

## Korean learning

The integrated `/korean` module uses protected relational learning storage and shared server operations, rather than a replaceable module JSON document. Setup, additive migration, API/model configuration, recovery, and release checks are documented in [docs/korean-learning.md](docs/korean-learning.md). Run `npm run test:korean-ui` for isolated desktop/phone browser checks; the regular `npm test` suite includes ephemeral PostgreSQL transaction tests. Use Node 22.12 or newer.
