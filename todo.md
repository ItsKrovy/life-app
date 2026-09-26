# Development plan

Revised: 2026-09-26. This document plans work for the coming days; it does not authorize implementation or deployment during the planning review.

## Direction and order

Make bill guidance trustworthy, protect edits during synchronization, then introduce reliable storage redundancy and current-cycle bill reservations. Preserve existing financial records and keep calculations consistent across web and Android.

1. Finish bill coverage and recovery correctness.
2. Fix cloud-save acknowledgement and concurrent-edit handling.
3. Design and validate Blob-first storage with Supabase replication and safe automatic failover.
4. Add Reserved Fund using the same bill-occurrence and reservation calculation.
5. Correct Savings monthly interest to accumulate from historical daily balances.
6. Improve remaining-time displays with calendar-based detail.
7. Move the daily cron execution window to 8:00 AM Mongolia time.

Priorities 1 and 2 are immediate fixes. Priority 3 needs an architecture decision before implementation. Priority 4 depends on the bill rules from Priority 1 and safe saves from Priority 2; it need not wait for the full storage migration.

## Current baseline

Repository inspection during this review found:

- `life-v2` is the active web app; `kotlin-life` is the Android client.
- `life-v2/src/lib/blob.functions.ts` currently calls database storage helpers. Names such as `saveJsonBlob` and the returned `source: "blob"` are legacy naming, not evidence that requests use Vercel Blob.
- `life-v2/src/lib/db/storage.ts` persists documents and files in the database. It also provides transactional, locked document updates used to protect concurrent changes.
- The repository includes a Blob-to-Supabase migration script. Existing production Blob contents, credentials, and synchronization status have not been verified.
- Document envelopes use `updatedAt`. The inspected generic save path does not enforce a revision comparison before replacing a document.
- `createModuleStore.markSynced` records the current cache as the synchronized base, even when an earlier payload was saved.
- Bills are automatically reserved within ten days, including overdue bills; later occurrences can be marked manually. This differs from reserving every bill in the current financial cycle.
- An authenticated nightly cron route exists, but its restricted execution window does not by itself provide a durable replication queue or prompt retries.

These are code observations, not a production audit. No test suite was rerun for this documentation review.

## Priority 1 — Trustworthy bill coverage and recovery

Bill reservations affect discretionary spending advice. Coverage must account for every commitment without allocating the same money or future savings twice.

### Existing progress

The previous plan recorded the following as complete, and corresponding calculation/copy changes and tests are present. Revalidate them when implementation resumes:

- [x] Allocate future saving capacity across commitments in due-date order.
- [x] Check every held bill's deadline in web guidance, even when the first bill is funded.
- [x] Distinguish missing daily-plan information from an unaffordable deadline.
- [x] Use **Bill commitments** instead of implying that all bills are covered.
- [x] Show unavailable FX estimates explicitly.
- [x] Add regression coverage for shared/staggered deadlines, missing FX, missing daily plans, and combined guidance.

The previous plan also recorded successful `npm test` and `npm run typecheck` runs; that is historical status, not validation from this review.

### Completed work

- [x] Define overdue recurrence behavior before changing calculations. Decide whether each missed occurrence remains payable, whether a payment clears one occurrence or several, and how explicitly skipped/cancelled occurrences behave. Do not invent or forgive arrears implicitly.
- [x] Use the same occurrence rules for due-soon totals, reservations, payment reconciliation, and mobile output. Currently, `dueSoonTotal` expands recurrences while reservations include only the next unpaid occurrence per bill.
- [x] Give each occurrence a stable identity so payments and reservations refer to the same obligation. Preserve month-end and annual leap-day behavior without recurrence drift.
- [x] Bound recovery guidance by the actual funding window. A daily plan cannot create savings after its applicable cycle ends. State that recovery estimates assume a constant daily plan and no additional discretionary spending; do not promise future income that has not been recorded.
- [x] Update Android `BillCopy` to inspect every commitment and distinguish unknown coverage, missing plans, and missed deadlines. Continue consuming shared server calculations rather than recreating financial logic in Kotlin.
- [x] Add Kotlin regression tests and rebuild the release APK after validation. Publishing or installing it is a separate rollout step.

**Acceptance:** totals and reservations agree for the same set of occurrences; earlier shortfalls constrain later bills; unknown inputs never produce reassuring coverage advice. Tests include arrears, payment reconciliation, month-end/leap-day recurrence, a funded first bill with an unfundable later bill, and a funding window that ends before the deadline.

Validated 2026-09-26: web test suite and TypeScript checks pass; all 28 web test
files also pass when executed directly. Android Firebase debug unit tests pass,
and the signed Firebase release APK was rebuilt. Occurrence, pause/resume,
payment, and funding-window rules are documented in
`life-v2/src/modules/subscriptions/README.md`. No deployment or APK installation
was performed.

## Priority 2 — Protect edits during cloud synchronization

A save acknowledgement must describe the exact state the server accepted. It must not mark newer local edits as synchronized.

- [x] Capture an immutable outgoing payload and its local generation/revision for each save.
- [x] Update the synchronized base from the acknowledged payload, or the canonical server result if the server merged it. Keep any newer local changes dirty.
- [x] Serialize writes per document or coalesce pending snapshots safely. Coalescing must preserve every logical edit that still belongs in the document.
- [x] Ensure remote refreshes and merge operations cannot replace edits made while a save/load is in flight.
- [x] Inspect the separate Savings planner store for equivalent acknowledgement races.
- [x] Preserve dirty state across failed saves and reloads, and retry without duplicating records.
- [x] Separate local save ordering from cross-device concurrency. A browser queue alone does not protect against another device, SMS handler, or cron writer; define server-side conditional updates and conflict handling in Priority 3.

**Acceptance:** delayed-response tests prove that revision 10 being acknowledged leaves revision 11 dirty; failures remain retryable; stale responses cannot regress the base; and server-merged content is represented correctly. Include rapid edits, refresh during save, retries, and reload recovery.

Implemented locally 2026-09-26: modules and Savings share serialized sync
operations, immutable outgoing snapshots, exact/canonical acknowledgement bases,
and recovery for recognized lost responses. Uncertain writes followed by a
changed remote copy require explicit reconciliation. Existing Savings cache keys
and its cloud envelope are preserved. No deployment was performed.

Validation: 13 delayed-response/reload regression tests pass; TypeScript, the full
web test runner, and the production build pass. ESLint was attempted, but the
repository configuration does not lint TypeScript files. See
`life-v2/docs/cloud-sync.md` for local metadata and concurrency limits, and
`life-v2/docs/storage-architecture.md` for the proposed server protocol.

## Priority 3 — Blob-first storage with Supabase replication

Implementation updated 2026-09-27: the independent Cloudflare Durable Object
coordinator, Blob-first staging, Supabase replica endpoint, durable retry alarms,
conditional app writes, and migration tooling are implemented. Migration now
freezes legacy writes before copying, resumes partial bootstraps, preserves exact
legacy log contents, verifies real Supabase replicas, and requires explicit
activation. Provider failures expose safe diagnostic codes.

See `life-v2/docs/storage-setup.md` for the exact setup/cutover commands and current
limitations. Local web tests/typechecks/build and Worker runtime tests/typechecks/
dry-run build pass. Live inspection found five legacy documents, no replicas,
and no initialized coordinator heads. **Production migration and dual-provider
rollout are not complete.** Deployed benchmarks, provider-outage exercises,
Blob quota/access verification, and cutover remain explicit rollout gates.

### Intended behavior

Prefer Vercel Blob for normal document access when it is healthy, usable, and known to contain current state. Automatically replicate accepted changes to Supabase. If Blob reaches a service limit or becomes unavailable, use Supabase when it can safely serve the operation. Reconcile Blob before returning traffic to it.

This is a proposed architecture change from the inspected database-backed implementation. Blob's latency advantage is a hypothesis to measure, not an established fact. Do not replace existing database transaction guarantees with unconditional object overwrites.

### Design decisions required before implementation

- [x] Inventory every reader and writer: web module stores, Savings planner, Android APIs, SMS ingestion, cron, logs, summaries, uploads, exports, and direct database calls. Identify which must participate in replication.
- [x] Define initial scope. Replicate the five active application documents and their tombstones; future modules must explicitly join the protocol. Uploaded files, snapshots, exports, and FX history remain Postgres-backed and outside this phase. This is document failover, not full-backend failover. See `life-v2/docs/storage-architecture.md`.
- [x] Define one authoritative ordering mechanism per document, including conditional writes, operation IDs, and an authority generation that prevents an old writer from committing after failover. Timestamps and hashes alone cannot establish safe concurrent ordering.
- [x] Specify how that authority remains available during a provider outage. A coordinator or retry queue hosted only in the unavailable database cannot guarantee independent Blob writes.
- [x] Define acknowledgement states: saved locally, durably accepted remotely, and replicated to both providers. A remote save may be acknowledged before replication only if both the accepted update and its retry obligation are durable and recoverable.
- [x] Choose a durable replication mechanism with a discoverable backlog and an automatic worker/schedule. A supported post-response callback may accelerate processing; it is not sufficient by itself to guarantee crash recovery.
- [x] Define a measurable replication-lag target, retry schedule, and escalation threshold. “Always current” is incompatible with asynchronous mirroring during outages; pending replication must remain tracked until repaired.
- [x] Verify current provider capabilities, conditional-write semantics, service-limit errors, caching behavior, runtime limits, and scheduler availability against official documentation when implementing. Do not hard-code assumed free-tier limits into this plan.
- [ ] Measure representative read/write latency and request cost before selecting the final path.

**Design checkpoint:** document the proposed write protocol, failure handling, and concurrency guarantees with examples. If safe independent Blob writes require disproportionate infrastructure, explicitly compare a Supabase commit authority with a Blob read replica. That alternative changes the Blob-first write goal and must be presented as a tradeoff, not silently substituted.

### Persistence rules

1. **Freshness precedes preference.** Prefer Blob only when its current revision is trustworthy. Avoid a Supabase request on every read only if the design supplies another reliable freshness check, including across server instances and after fallback writes.
2. **A stale fallback is not a successful current read.** If Blob accepted revision 43 but Supabase has only 42, a Blob outage must not silently return 42 as current. Recover 43 from durable state, or expose temporary unavailability/stale read-only data clearly and preserve local edits.
3. **Retry the same operation.** A timeout may occur after a provider committed. Reuse the operation ID and reconcile the outcome before replaying or failing over; do not duplicate financial records or effects.
4. **Prevent divergent writers.** Revision checks and authority changes must stop separate server instances from independently overwriting each other's accepted state. Equal revisions with different content are a conflict, not a reason to choose a provider arbitrarily.
5. **Replicate deletions.** Use versioned deletion records or an equivalent mechanism; retain them until lagging replicas cannot resurrect deleted data. Apply this to both deleted entities inside documents and deleted documents/files in scope.
6. **Keep retries durable.** Retry transient failures with bounded backoff and jitter. Exhausting an immediate retry budget must not discard the pending operation.
7. **Preserve existing access controls.** Backend routing must retain authentication, document ownership rules, and private financial-data access.

### Failure and recovery behavior

| Situation | Required behavior |
| --- | --- |
| Both providers accept the update | Record the exact accepted revision as replicated. |
| Blob accepts; Supabase fails | Preserve Blob state and durable replication intent. Mark Supabase behind; retry automatically. Do not serve its older copy as current. |
| Blob fails; Supabase accepts | Acknowledge the update only under the safe failover protocol. Mark Blob behind and route subsequent operations using shared authority/freshness state. |
| Neither can safely accept the update | Report the save failure, retain local dirty state, and do not claim remote synchronization. |
| Timeout leaves the outcome uncertain | Resolve or retry the same operation idempotently before advancing state. |
| Blob becomes reachable again | Reconcile outstanding changes and deletions, verify revisions/content, then restore preference. Reachability alone is insufficient. |

Classify read and write capability separately: Blob may serve reads while rejecting writes. Quota, rate-limit, timeout, corrupt-response, and provider-credential failures need appropriate backoff and diagnostics. User authorization failures must remain authorization failures, not trigger an access-control bypass through another backend.

Keep ordinary successful failover invisible. Show a user-facing warning when saving fails, current data cannot be established, or local edits need attention. Log provider, operation ID, revision, failure class, replication lag, conflicts, and recovery without financial payloads or secrets.

### Implementation stages and acceptance

- [x] **Protocol first:** add version/operation metadata and concurrency tests while retaining current storage behavior. Audit all writers so none bypass the protocol.
- [x] **Replication next:** introduce the shared persistence layer, durable backlog, retries, and reconciliation. Preserve existing merge and transaction behavior.
- [ ] **Backfill:** establish a verified baseline from current data; capture writes made during backfill and verify deletions, counts, revisions, and content. Do not assume old Blob data is current.
- [ ] **Shadow validation:** compare replicated state without serving it as authoritative. Test crash recovery and replica lag before enabling failover.
- [ ] **Controlled routing:** enable Blob preference and automatic fallback only after correctness checks pass. Keep a rollback path that preserves the newest accepted writes.

Required tests cover healthy preference, mirroring, quota and write-only failures, stale fallback reads, both-provider outages, commit-then-timeout, process termination between persistence and acknowledgement, durable retries after restart, simultaneous devices/server instances, SMS/cron concurrency, duplicate effects, deletion resurrection, conflicting revisions, and recovery in both directions. Reconciliation must be idempotent, and Blob must not regain preference before catch-up is verified.

## Priority 4 — Reserved Fund

Implemented locally 2026-09-27. Reserved Fund now uses the active recorded
Spend cycle, includes arrears and the inclusive cycle-end boundary, expands all
unpaid recurring occurrences through that boundary, and unions them with the
existing ten-day and manual commitments by stable occurrence identity. The
cycle subtotal, funded amount, shortfall, additional commitments, and spendable
amount remain distinct. Missing cycles and FX are explicit. Web, mobile
snapshots, Android cards/reminders, and discretionary advice consume the shared
server result; older mobile fields remain available. See
`life-v2/src/modules/subscriptions/README.md` for the finalized rules.

### Purpose and proposed scope

**Reserved Fund** is the amount required for unpaid bills in the current financial cycle. It is derived from bills, payment state, cycle boundaries, and FX estimates. It reduces discretionary spending advice without moving money or changing the actual account balance.

The previous document referred to a detailed specification “below this heading,” but no such specification was present. The following is a proposed scope, with unresolved rules identified explicitly.

- [x] Use the recorded financial cycle rather than assuming a calendar month. Define which boundary includes bills due exactly when the next cycle begins and what to show before a cycle exists.
- [x] Use the occurrence and arrears rules established in Priority 1. Decide how unpaid bills carried from earlier cycles enter the fund.
- [x] Reserve each unpaid occurrence due in the cycle once, including multiple occurrences of a recurring bill when applicable. Define treatment of paused, cancelled, edited, or partially paid obligations.
- [x] Replace or extend the existing reservation calculation with one shared set of occurrences. Current-cycle bills, automatic ten-day commitments, and manual commitments must be deduplicated by occurrence identity before affecting spendable money.
- [x] Decide whether the ten-day window still includes next-cycle bills and whether manually marked bills outside the cycle remain additional commitments. Keep the current-cycle subtotal distinct from total commitments if both are displayed.
- [x] Recalculate after bill creation/edit/deletion, payments, cycle changes, and FX updates. Show incomplete/unknown estimates explicitly; never treat missing FX as zero.
- [x] Keep required reservation, currently funded amount, shortfall, and spendable amount distinct. Define the input balance/leftover carefully so existing savings and bill deductions are not applied twice.
- [x] On payment, clear the matching unpaid obligation and apply the existing payment/accounting behavior exactly once. Releasing a reservation must not create income or a second balance adjustment.
- [x] Expose the shared result consistently in Home, Spend, Bills, Android snapshots, notifications, and discretionary advice where relevant. Preserve compatibility with older mobile clients during rollout.

**Acceptance:** a bill appearing in both Reserved Fund and existing commitments reduces spendable money once. Paying it does not deduct twice or create a windfall. Tests cover empty cycles, boundary dates, multiple occurrences, arrears, paused/deleted bills, partial payments if supported, FX changes/missing rates, insufficient funds, cycle rollover, reload, and web/Android agreement.

## Priority 5 — Savings interest based on daily balances

### Problem and intended behavior

The Savings **This month** amount does not match the user's internet bank. The user describes interest accruing each day on that day's eligible savings balance, accumulating through the month, and being credited to Savings after a 10% interest-tax deduction. Treat 10% as the user-reported account rule to confirm during implementation, not a universal rule for every savings product.

The inspected demand-account projection in `life-v2/src/modules/savings/lib/calc.ts` estimates already elapsed days using today's balance and combines that with projected remaining interest. That can retroactively apply a new deposit to earlier days and makes a full-month forecast easy to confuse with interest earned so far. Inspect the selected account's calculation path and all **This month** displays before implementing the correction.

### Example to preserve

If the eligible balance is ₮1,632,000 for days 1–13, and a ₮200,000 deposit becomes interest-eligible on day 14:

- Days 1–13 accrue interest on ₮1,632,000.
- Day 14 onward accrues interest on ₮1,832,000, until another balance or rate change.
- The deposit does not change interest already earned for days 1–13.
- Monthly gross interest is the sum of those daily accruals. For the reported 10% deduction, tax is 10% of gross interest and the credited amount is the remaining 90%, subject to the bank's rounding rules.

The day-14 effective date is illustrative. Confirm whether a deposit earns interest on its transaction date or a later value date; do not guess the annual rate or an exact interest amount from this example.

### Required work

- [ ] Reconstruct eligible daily balances from a reliable opening balance and dated actual deposits, withdrawals, adjustments, and credited interest. Planned transfers must not accrue interest before they happen.
- [ ] Calculate each day's gross interest from that day's eligible balance and applicable rate, then sum elapsed eligible days for month-to-date accrual. A conceptual annual-rate formula is `daily balance × annual rate / day-count basis`; verify the account's actual convention before choosing the divisor or rounding sequence.
- [ ] Confirm annual/monthly rate interpretation, 365/366-day convention, daily versus payout rounding, bank timezone/cutoff, whether today is included, deposit/withdrawal value dates, and the monthly accrual/credit period. Keep product-specific rules separate from term or maturity-only accounts.
- [ ] Replace ambiguous **This month** wording with distinct values: **Accrued this month (gross)**, **Estimated tax**, **Accrued this month (net estimate)**, and **Projected month-end payout** where useful. Label **Interest credited** separately as an actual recorded amount.
- [ ] Forecast the rest of the month separately from earned-to-date interest. State future-balance assumptions; hypothetical deposits may affect a forecast but never historical accrual.
- [ ] Accumulate unpaid interest separately from the actual savings balance. For this monthly-credit behavior, add only the actual net credit to principal on its effective credit date; do not compound uncredited daily accrual.
- [ ] Integrate with the existing monthly-interest reminder and Savings ledger. Recording the bank's actual net credit must update balance and logged interest once, without deducting tax again, adding the estimate as another deposit, or duplicating a previously recorded credit.
- [ ] Associate a credit with its earning period separately from its posting date, including a prior month's interest paid in the following month. Preserve actual bank credits and show any difference from the estimate without silently rewriting them.
- [ ] Handle incomplete historical data explicitly. Use a confirmed opening balance or a dated accrual baseline when available; otherwise show a partial/unknown estimate and its start date. Never assume today's balance existed since the first of the month.
- [ ] Recalculate affected periods after backdated corrections, preserve history across month rollover and reload, and align dashboard cards, exports, and other consumers of monthly-interest values.

### Manual accumulated-interest baseline

- [ ] Let the user enter the interest already accumulated according to their bank, with an explicit **Accrued through** date and whether the entered amount is gross or already after tax. Support zero. Explain whether that date's interest is included so the starting day cannot be counted twice.
- [ ] Treat this entry as a replacement baseline for the selected month's accrued interest through that date. Continue adding calculated daily interest only after the covered date, using actual eligible balances. Editing the baseline replaces the previous baseline; it must not add another interest amount on top.
- [ ] Keep this baseline separate from principal, deposits, and credited interest. Setting accumulated interest must not increase the Savings balance or logged credited-interest total.
- [ ] Preserve the baseline across reloads and synchronization. A correction to history before the baseline must not silently replace the bank-confirmed amount; flag it for review when relevant. Changes after the baseline recalculate only the subsequent accrual.
- [ ] If the user enters an after-tax amount, retain that distinction and avoid taxing it again. Any gross equivalent inferred for display must be labeled as an estimate subject to bank rounding.

### Monthly review and application to Savings

- [ ] On the 1st of each month, show an in-app confirmation for the **previous month's** accumulated interest: “Does this match your bank?” Display the earning period, accumulated gross interest, the configured tax deduction, and the expected net credit with clear labels.
- [ ] Let the user confirm the amount or correct it to match the bank before choosing **Confirm and apply to Savings**. If the bank provides only the actual net credit, accept it directly without deducting tax a second time. Capture the actual credit date separately from the earning period.
- [ ] Apply the confirmed net credit to the Savings balance and logged interest exactly once through the existing monthly-interest reminder/ledger flow. Extend that flow rather than creating a second independent reminder or posting path.
- [ ] Do not post an estimated payout automatically just because the month changed. If the bank has not credited it yet, keep the review pending. Confirmation records a bank credit in the app; it does not initiate a bank transfer.
- [ ] If the app is closed on the 1st, show the pending review on the next visit. Retain separate outstanding periods when multiple months were missed; follow existing enrollment rules without inventing pre-enrollment obligations. Use the configured bank/account timezone for month boundaries.
- [ ] Start the new month's accrual independently of the previous month's pending review. A later-confirmed credit affects eligible principal from its actual value date, with subsequent accrual recalculated as needed.
- [ ] Prevent duplicate application across repeated clicks, reloads, and concurrent devices using the existing stable monthly receipt identity. Correcting a previously applied credit must adjust only the difference and preserve its history, not create another full credit.

**Additional acceptance:** a manually entered baseline plus subsequent daily accrual survives reload without double-counting its covered dates. Test gross and net baselines, zero amounts, baseline corrections, month boundaries, a missed 1st, several outstanding months, confirmation with corrected net credit, credit-date recalculation, and duplicate/concurrent confirmation. Pending interest never increases principal before confirmation; each confirmed month's net credit increases it once.

**Acceptance:** adding ₮200,000 effective on day 14 changes accrual from that day forward while preserving days 1–13. Tests cover unchanged balances, multiple deposits and withdrawals, rate changes, backdated edits, first/last-day transactions, February/leap years, bank rounding, 10% tax applied once, incomplete history, month rollover, delayed credit, and duplicate credit confirmation. Validate against a bank example with known rate, dates, and credited amount before claiming a match. No implementation is requested as part of this plan update.

## Priority 6 — Calendar-based remaining-time detail

Add a readable calendar breakdown alongside the exact day count in relevant goal/target-date countdowns. Inspect existing countdown surfaces and use the same calculation wherever that target appears.

Example presentation requested by the user:

> **⏳ 11,746 days remaining**
> That’s approximately **32 years, 1 month, and 28 days**. Calendar-day calculations account for varying month lengths and leap years.

These numbers illustrate the wording, not a fixed conversion: the correct years/months/days depend on the actual start and target dates.

- [ ] Calculate remaining calendar days from today's date to the configured target date in the app's timezone. Define today as day zero, so tomorrow is one day remaining.
- [ ] Derive years, months, and remaining days from the same date pair using calendar arithmetic, not division by 365 or 30. Define consistent end-of-month and leap-day handling.
- [ ] Show the exact day total prominently, with the calendar breakdown and a short explanation underneath. Handle singular/plural units and omit empty units where appropriate.
- [ ] Refresh when the local date or target changes. Show a clear reached/past-target state instead of a misleading negative countdown, and handle a missing target explicitly.

**Acceptance:** both displays use the same dates and timezone. Tests cover tomorrow, today, past targets, month-end, leap-day targets, year boundaries, and date rollover. Do not hard-code the sample figures or imply every 11,746-day interval has the same calendar breakdown.

## Priority 7 — Move the cron window to 8:00 AM

Move the existing daily cron job from its midnight window to **08:00 AM in Asia/Ulaanbaatar**. Preserve the current ten-minute tolerance unless implementation reveals a reason to revise it: the intended allowed window is **08:00–08:10**, matching the existing boundary convention.

- [ ] Update the server-side allowed window in `life-v2/src/lib/cron.ts`, its tests, and related documentation.
- [ ] Update the external scheduler that calls `/api/cj` to run at 08:00 Asia/Ulaanbaatar (00:00 UTC under the current UTC+8 offset). Changing the server guard alone does not reschedule the job. Identify the scheduler configuration and coordinate both changes during rollout.
- [ ] Preserve authentication and once-per-business-date behavior. Verify which financial date the job processes at 08:00; do not shift cycle, summary, or FX date attribution accidentally.
- [ ] Verify retries within the window do not duplicate effects, calls outside it are rejected as intended, and the transition does not skip or run the same day's financial work twice.

**Acceptance:** scheduled execution and the server guard agree on the morning window. Test before/open/close/after boundaries in Mongolia time and their UTC equivalents. Record any external scheduler change still required before declaring rollout complete. This is a future implementation task; no scheduler is changed by this plan update.

## Suggested work sessions

These are ordered work sessions, not a promise that the storage migration can be finished in a few days.

| Session | Focus | Reviewable result |
| --- | --- | --- |
| 1 | Bill rules and remaining coverage fixes | Documented occurrence/payment rules, shared calculation tests, corrected Android guidance. |
| 2 | Save acknowledgement races | Exact-payload tracking and delayed-response/reload regression tests. |
| 3 | Storage inventory and protocol design | Data/writer map, measured baseline, failure protocol, infrastructure and scope decisions. |
| 4 | Reserved Fund specification and first implementation, once rules are settled | One reservation calculation with deduplication and cycle-boundary tests. |
| 5 | Savings daily accrual and monthly-interest labels | Historical balance calculation, clear accrued/forecast/credited amounts, and tax/credit reconciliation tests. |
| 6 | Countdown detail and morning cron window | Calendar-boundary tests and coordinated scheduler/server-window rollout plan. |
| Later sessions | Storage replication, backfill, shadow validation, and rollout | Each stage independently validated before enabling automatic failover. |

## Validation and handoff for future implementation

- [ ] Run relevant regression tests and `npm run typecheck` in `life-v2`; run `npm test` for shared financial or persistence changes.
- [ ] Run lint and build checks appropriate to changed files. Inspect available formatting tools before prescribing a formatting command; no format script is currently declared.
- [ ] Run Kotlin tests and the release build when Android changes.
- [ ] Verify financial labels and amounts across affected screens and mobile output.
- [ ] For storage changes, document metadata/schema migration, scheduling, retry limits, recovery, rollback, and any remaining single-provider dependencies.
- [ ] Report changed files, test results, unresolved decisions, and rollout requirements. Separate local validation from production migration/deployment.
