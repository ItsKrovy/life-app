# Finance email reports

Life calculates finance facts in the existing backend, asks OpenAI to explain only those facts, saves the exact report, and sends HTML plus plain text through the existing Resend account. Finance documents are read through their accepted storage authority. Reporting never writes finance documents, emits Pusher invalidations, or adds client polling. Windows uses the hosted web action; Android has the same action in Spend.

HTML emails follow the user's root `mail-design.html` reference: a forest-green hero, lime accents, pale cards, category bars, cash/savings panel and numbered actions. All amounts, ratios, comparisons and dates come from saved facts. The full AI commentary, unavailable comparisons and data-quality notes remain included; the plain-text alternative retains the full report. The reference's example figures are not embedded in production output. The original reference is excluded from deployment uploads.

The configured recipient is `my.as.glpzghoo@gmail.com`; the sender is `finance@glpzghoo.space`. Reports are English. Automatic reports run Monday approximately 09:00–09:59 Asia/Ulaanbaatar, covering the last completed Monday–Sunday. A daily dispatcher at `0 1 * * *` UTC recovers missed jobs independently of the existing morning maintenance at `0 0 * * *`.

Manual overviews begin at local midnight on the same weekday last week and end at the captured request time today. Today's partial activity appears separately and never enters completed-day percentage changes. Last-month comparisons use the same ordinal starting weekday in the previous calendar month; an absent fifth weekday is unavailable.

## Configuration and activation

Production uses these server variables (templates are in `.env.example`):

```dotenv
FINANCE_REPORTS_ENABLED=true
FINANCE_REPORTS_SCHEDULED_ENABLED=true
FINANCE_REPORT_TO=my.as.glpzghoo@gmail.com
FINANCE_REPORT_FROM=finance@glpzghoo.space
FINANCE_REPORT_TIMEZONE=Asia/Ulaanbaatar
FINANCE_REPORT_LANGUAGE=English
FINANCE_REPORT_COMPARE_POLICY=ordinal-weekday
FINANCE_REPORT_RETENTION_DAYS=90
FINANCE_REPORT_MODEL=gpt-6-astra
FINANCE_REPORT_MONTHLY_BUDGET_USD=5
OPENAI_API_KEY=<existing production secret>
RESEND_API_KEY=<existing-account secret>
RESEND_WEBHOOK_SECRET=<signing secret>
CRON_SECRET=<same value as X_CRON_SECRET when that legacy variable exists>
```

The user selected GPT-6 Astra with high reasoning effort and a $5 monthly AI budget. Requests use Standard processing and a 6,000-token total output allowance, including reasoning. The model supports Responses and structured output ([OpenAI model documentation](https://developers.openai.com/api/docs/models/gpt-6-astra)). The schema permits only known scalar metric tokens and evidence IDs, and application code inserts authoritative amounts. Requests use `store: false` and a compact allowlist of aggregate evidence; no account numbers, raw SMS or merchant notes are sent to AI. `store: false` does not override provider abuse-monitoring retention.

Every production AI call, including previews, manual requests and retries, first reserves a conservative upper estimate in `finance_report_ai_usage` under a monthly database lock. Completed calls release unused reservation and record token usage. The guard uses an input ceiling of $25/M (covering listed Astra input/cache-write classes) and $50/M output, verified 2026-11-07, deliberately overestimating ordinary Standard input costs. The configured limit defaults to $5 per UTC calendar month. Failed requests with confirmed API rejection release their reservation; uncertain calls retain it. This is a feature-specific guard based on recorded usage and these pricing assumptions, not a cap on other OpenAI projects or account charges. If the budget is reached, no cheaper model is substituted; normal factual-only fallback/recovery applies. Review the pricing assumptions if provider rates change. Protected status includes spending/reservation totals. Operational storage failures retain reservations conservatively.

Keep `FINANCE_REPORTS_SCHEDULED_ENABLED=false` during the first manual inbox test. `FINANCE_REPORTS_ENABLED` defaults to false, and non-production Vercel deployments always disable delivery. Ordinary local previews do not call AI or send email. Domain verification is required in Resend. The webhook URL is `https://glpzghoo.space/api/reports/webhook`, subscribed to `email.sent`, `email.delivered`, `email.bounced`, and `email.failed`.

After checking an AI preview, send one manual overview and confirm both the saved delivery event and the actual inbox email, including its HTML, text and spam placement. Then enable scheduled delivery. On first dispatch, only the latest completed week is created; later missed weeks catch up two jobs at a time. Redeploy after changing production variables.

The Marketplace installation was not provisioned: it required a paid plan for the existing Resend team. The user selected direct use of the existing account. No older Resend resource needs to be deleted for this implementation.

## Preview and operation

Run `npm run reports:preview` in `web` to build a deterministic preview from accepted current documents. Add `-- --manual` for a manual period or `-- --ai` for an explicitly billed AI preview. `FINANCE_REPORT_PREVIEW_AT` freezes the preview instant. Output is private, excluded from Git and Vercel uploads, and stored in `web/.finance-report-preview/`. Open `report.html` and `report.txt`; `facts.json` retains the calculated evidence and source fingerprints.

For a hosted check, run `node --env-file=.env --import tsx scripts/check-finance-report.ts --base=https://glpzghoo.space`. Add `--preview-ai` to inspect an AI preview or `--send` for one deliberate email request. The sending check persists its request ID privately and reuses it on retries. It prints only job status, never report contents or credentials.

For an explicit design update, `scripts/rerender-finance-report.ts <reportId> <stableRequestId>` prepares a new revision from the original frozen facts and saved commentary, with no new AI call. Submit its returned report ID to the authenticated retry route to deliver the saved replacement. The subject identifies it as an updated design.

Authenticated operational routes:

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/reports/status` | GET | Setup gaps, delivery IDs, statuses and sanitized failures; web session required. |
| `/api/reports/preview` | POST | Deterministic preview; `{ "withAi": true }` opts into one AI call. |
| `/api/reports/request` | POST | `{ "requestId": "<stable UUID>" }`; web session + same origin, or validated mobile secret. |
| `/api/reports/retry` | POST | `{ "reportId": "<saved ID>" }`; resumes frozen facts and payload, within attempt/lease limits. |
| `/api/reports/reconcile` | POST | Reads Resend status without sending; `{ "reportId": "...", "providerEmailId": "..." }`. Provider ID is optional if already saved. Recipient and report tag must match. |
| `/api/reports/correct` | POST | Explicit corrected revision with `{ "reportId": "...", "requestId": "<new stable UUID>" }`; leaves the original untouched. |
| `/api/reports/dispatch` | GET | Cron-authenticated scheduling and recovery. |
| `/api/reports/webhook` | POST | Raw-body Svix signature verification and durable event deduplication. |

Browser mutations require the correct Origin. Operational previews, corrections, reconciliation and status require the web password gate even if general application authentication was disabled. Clients cannot choose another recipient. New manual overviews and corrections each have a durable three-per-24-hour limit; retries are bounded to eight claims. No request relies on work continuing after its response.

## Recovery and data limitations

Postgres initializes the private report, dispatch, event and AI-usage tables automatically using the existing schema initializer. They are also represented in Drizzle. The recipient/week checkpoint and report creation share a transaction. A five-minute expiring lease plus owner token fences concurrent workers; database locks are released before external calls. Report routes request a 300-second Vercel function budget through Nitro's per-route configuration.

Generation progresses through `pending → facts → ready` (or `factual_only`). Delivery distinguishes `pending`, `sending`, `unknown`, `accepted`, `delivered`, `bounced`, and `failed`. API acceptance does not prove inbox placement. Webhooks and explicit provider reconciliation establish provider delivery state. An email timeout retains the original payload/key and possible-send timestamp. Resend's idempotency lifetime is 24 hours; this implementation stops automatic send retries at 23 hours and requires reconciliation. A later HTTP rejection cannot erase that earlier uncertainty. Never clear an uncertain job and blindly resend it; reconcile it first.

Transient retries are bounded and recovered by the daily dispatcher, so an unfinished stage may wait until the next day. Explicit retry can resume sooner within the same provider window. Failed AI generation preserves facts. After 24 hours, a retry sends one clearly labeled factual report and does not send another automatically when AI recovers. Source read failures produce failed jobs, never fabricated zero reports.

Private report bodies, facts and usage are purged after 90 days for terminal jobs. Permanent report identities and delivery tombstones remain to prevent old periods or request IDs from being resent. Unresolved jobs retain their contents for reconciliation. Webhook event receipts are pruned on the same retention schedule; terminal state still prevents replay regressions.

The report preserves cents in integer hundredths, deduplicates current/archive expenses and SMS/payment/source identities, and separates purchases, essential/standalone bill receipts, transfers, self-tax, loans, refund cash, recoveries, and betting. Actual paid MNT amounts win over older FX estimates. Bank flows overlap these ledgers and are never added to purchase spending. Budget history must predate the day it describes; today's changed limit is not applied retroactively. Historical savings require a dated confirmed opening balance and ledger. Upcoming FX bills are estimates with recorded rate/date; missing conversions are listed separately. Carried bank balances retain their observed date. Current runway/obligations are labeled separately from closed-week facts.

The initial assessment is deliberately conservative: incomplete history produces `insufficient_data`, evidence of overspending or increased discretionary purchases can produce `worse`, and other cases remain `mixed`. Unclassified inflows and incomplete account coverage prevent an unsupported general `improved` verdict.

## Validation

Focused tests cover calendar/month/DST boundaries, all manual weekdays, cents and duplicate identities, historical gaps, original payments versus refunds, source-read stability, actual FX payment amounts, AI evidence validation, HTML escaping, provider errors and signatures, real Postgres concurrent claims/checkpoints, frozen retry payloads, provider uncertainty, webhook ordering/replays, corrections, request limits and retention. Browser tests cover interrupted requests and safe retries across reloads, plus disabled setup and authenticated endpoints. Android API tests cover the equivalent authenticated request/retry contract.

The full existing web suite has an unrelated baseline failure in `bank-ledger.test.ts` expecting a merged `GOLOMT` sender; it reproduces from the original HEAD. The cron schedule assertion was updated to preserve the existing morning schedule while checking the independent report dispatcher. Android unit tests and a signed Firebase release APK build pass. This workspace's signing file is `mobile/keystore.jks`; the local build used an external Gradle `finalizeDsl` override because the existing properties refer to missing `release.keystore`. Signing configuration and keys were not changed in the repository.

Live verification on 2026-11-07 generated an Astra preview, delivered a complete manual report, recorded Resend delivery events, and checked both MIME alternatives against the saved content. The first message was moved from Spam into Inbox. The user then added `_dmarc` with `v=DMARC1; p=none;`, confirmed directly on the authoritative Cloudflare nameserver. The replacement using the supplied design arrived in Inbox automatically. Layout checks passed at 320, 390 and 900 pixels. The two Astra generations used a conservative total estimate of $0.38615; the design-only replacement made no additional AI call.

Production activation is complete: authenticated status reports delivery and scheduled dispatch enabled, no missing setup variables, and both test revisions delivered. A deterministic production preview confirmed the supplied design is live without another AI call. The first automatic dispatcher recovers only the latest completed week; subsequent normal reports are due Monday around 09:00 Ulaanbaatar with daily recovery.
