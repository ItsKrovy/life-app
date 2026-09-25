# Development plan

Revised: 2026-09-25. This document plans work for the coming days; it does not authorize implementation or deployment during the planning review.

## Direction and order

Make bill guidance trustworthy, protect edits during synchronization, then introduce reliable storage redundancy and current-cycle bill reservations. Preserve existing financial records and keep calculations consistent across web and Android.

1. Finish bill coverage and recovery correctness.
2. Fix cloud-save acknowledgement and concurrent-edit handling.
3. Design and validate Blob-first storage with Supabase replication and safe automatic failover.
4. Add Reserved Fund using the same bill-occurrence and reservation calculation.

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

### Remaining work

- [ ] Define overdue recurrence behavior before changing calculations. Decide whether each missed occurrence remains payable, whether a payment clears one occurrence or several, and how explicitly skipped/cancelled occurrences behave. Do not invent or forgive arrears implicitly.
- [ ] Use the same occurrence rules for due-soon totals, reservations, payment reconciliation, and mobile output. Currently, `dueSoonTotal` expands recurrences while reservations include only the next unpaid occurrence per bill.
- [ ] Give each occurrence a stable identity so payments and reservations refer to the same obligation. Preserve month-end and annual leap-day behavior without recurrence drift.
- [ ] Bound recovery guidance by the actual funding window. A daily plan cannot create savings after its applicable cycle ends. State that recovery estimates assume a constant daily plan and no additional discretionary spending; do not promise future income that has not been recorded.
- [ ] Update Android `BillCopy` to inspect every commitment and distinguish unknown coverage, missing plans, and missed deadlines. Continue consuming shared server calculations rather than recreating financial logic in Kotlin.
- [ ] Add Kotlin regression tests and rebuild the release APK after validation. Publishing or installing it is a separate rollout step.

**Acceptance:** totals and reservations agree for the same set of occurrences; earlier shortfalls constrain later bills; unknown inputs never produce reassuring coverage advice. Tests include arrears, payment reconciliation, month-end/leap-day recurrence, a funded first bill with an unfundable later bill, and a funding window that ends before the deadline.

## Priority 2 — Protect edits during cloud synchronization

A save acknowledgement must describe the exact state the server accepted. It must not mark newer local edits as synchronized.

- [ ] Capture an immutable outgoing payload and its local generation/revision for each save.
- [ ] Update the synchronized base from the acknowledged payload, or the canonical server result if the server merged it. Keep any newer local changes dirty.
- [ ] Serialize writes per document or coalesce pending snapshots safely. Coalescing must preserve every logical edit that still belongs in the document.
- [ ] Ensure remote refreshes and merge operations cannot replace edits made while a save/load is in flight.
- [ ] Inspect the separate Savings planner store for equivalent acknowledgement races.
- [ ] Preserve dirty state across failed saves and reloads, and retry without duplicating records.
- [ ] Separate local save ordering from cross-device concurrency. A browser queue alone does not protect against another device, SMS handler, or cron writer; define server-side conditional updates and conflict handling in Priority 3.

**Acceptance:** delayed-response tests prove that revision 10 being acknowledged leaves revision 11 dirty; failures remain retryable; stale responses cannot regress the base; and server-merged content is represented correctly. Include rapid edits, refresh during save, retries, and reload recovery.

## Priority 3 — Blob-first storage with Supabase replication

### Intended behavior

Prefer Vercel Blob for normal document access when it is healthy, usable, and known to contain current state. Automatically replicate accepted changes to Supabase. If Blob reaches a service limit or becomes unavailable, use Supabase when it can safely serve the operation. Reconcile Blob before returning traffic to it.

This is a proposed architecture change from the inspected database-backed implementation. Blob's latency advantage is a hypothesis to measure, not an established fact. Do not replace existing database transaction guarantees with unconditional object overwrites.

### Design decisions required before implementation

- [ ] Inventory every reader and writer: web module stores, Savings planner, Android APIs, SMS ingestion, cron, logs, summaries, uploads, exports, and direct database calls. Identify which must participate in replication.
- [ ] Define initial scope. Start with application documents; decide separately how uploaded files and database-only data such as FX history are handled. Do not claim full-backend failover while required data or routes still depend on the failed provider.
- [ ] Define one authoritative ordering mechanism per document, including conditional writes, operation IDs, and an authority generation that prevents an old writer from committing after failover. Timestamps and hashes alone cannot establish safe concurrent ordering.
- [ ] Specify how that authority remains available during a provider outage. A coordinator or retry queue hosted only in the unavailable database cannot guarantee independent Blob writes.
- [ ] Define acknowledgement states: saved locally, durably accepted remotely, and replicated to both providers. A remote save may be acknowledged before replication only if both the accepted update and its retry obligation are durable and recoverable.
- [ ] Choose a durable replication mechanism with a discoverable backlog and an automatic worker/schedule. A supported post-response callback may accelerate processing; it is not sufficient by itself to guarantee crash recovery.
- [ ] Define a measurable replication-lag target, retry schedule, and escalation threshold. “Always current” is incompatible with asynchronous mirroring during outages; pending replication must remain tracked until repaired.
- [ ] Verify current provider capabilities, conditional-write semantics, service-limit errors, caching behavior, runtime limits, and scheduler availability against official documentation when implementing. Do not hard-code assumed free-tier limits into this plan.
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

- [ ] **Protocol first:** add version/operation metadata and concurrency tests while retaining current storage behavior. Audit all writers so none bypass the protocol.
- [ ] **Replication next:** introduce the shared persistence layer, durable backlog, retries, and reconciliation. Preserve existing merge and transaction behavior.
- [ ] **Backfill:** establish a verified baseline from current data; capture writes made during backfill and verify deletions, counts, revisions, and content. Do not assume old Blob data is current.
- [ ] **Shadow validation:** compare replicated state without serving it as authoritative. Test crash recovery and replica lag before enabling failover.
- [ ] **Controlled routing:** enable Blob preference and automatic fallback only after correctness checks pass. Keep a rollback path that preserves the newest accepted writes.

Required tests cover healthy preference, mirroring, quota and write-only failures, stale fallback reads, both-provider outages, commit-then-timeout, process termination between persistence and acknowledgement, durable retries after restart, simultaneous devices/server instances, SMS/cron concurrency, duplicate effects, deletion resurrection, conflicting revisions, and recovery in both directions. Reconciliation must be idempotent, and Blob must not regain preference before catch-up is verified.

## Priority 4 — Reserved Fund

### Purpose and proposed scope

**Reserved Fund** is the amount required for unpaid bills in the current financial cycle. It is derived from bills, payment state, cycle boundaries, and FX estimates. It reduces discretionary spending advice without moving money or changing the actual account balance.

The previous document referred to a detailed specification “below this heading,” but no such specification was present. The following is a proposed scope, with unresolved rules identified explicitly.

- [ ] Use the recorded financial cycle rather than assuming a calendar month. Define which boundary includes bills due exactly when the next cycle begins and what to show before a cycle exists.
- [ ] Use the occurrence and arrears rules established in Priority 1. Decide how unpaid bills carried from earlier cycles enter the fund.
- [ ] Reserve each unpaid occurrence due in the cycle once, including multiple occurrences of a recurring bill when applicable. Define treatment of paused, cancelled, edited, or partially paid obligations.
- [ ] Replace or extend the existing reservation calculation with one shared set of occurrences. Current-cycle bills, automatic ten-day commitments, and manual commitments must be deduplicated by occurrence identity before affecting spendable money.
- [ ] Decide whether the ten-day window still includes next-cycle bills and whether manually marked bills outside the cycle remain additional commitments. Keep the current-cycle subtotal distinct from total commitments if both are displayed.
- [ ] Recalculate after bill creation/edit/deletion, payments, cycle changes, and FX updates. Show incomplete/unknown estimates explicitly; never treat missing FX as zero.
- [ ] Keep required reservation, currently funded amount, shortfall, and spendable amount distinct. Define the input balance/leftover carefully so existing savings and bill deductions are not applied twice.
- [ ] On payment, clear the matching unpaid obligation and apply the existing payment/accounting behavior exactly once. Releasing a reservation must not create income or a second balance adjustment.
- [ ] Expose the shared result consistently in Home, Spend, Bills, Android snapshots, notifications, and discretionary advice where relevant. Preserve compatibility with older mobile clients during rollout.

**Acceptance:** a bill appearing in both Reserved Fund and existing commitments reduces spendable money once. Paying it does not deduct twice or create a windfall. Tests cover empty cycles, boundary dates, multiple occurrences, arrears, paused/deleted bills, partial payments if supported, FX changes/missing rates, insufficient funds, cycle rollover, reload, and web/Android agreement.

## Suggested work sessions

These are ordered work sessions, not a promise that the storage migration can be finished in a few days.

| Session | Focus | Reviewable result |
| --- | --- | --- |
| 1 | Bill rules and remaining coverage fixes | Documented occurrence/payment rules, shared calculation tests, corrected Android guidance. |
| 2 | Save acknowledgement races | Exact-payload tracking and delayed-response/reload regression tests. |
| 3 | Storage inventory and protocol design | Data/writer map, measured baseline, failure protocol, infrastructure and scope decisions. |
| 4 | Reserved Fund specification and first implementation, once rules are settled | One reservation calculation with deduplication and cycle-boundary tests. |
| Later sessions | Storage replication, backfill, shadow validation, and rollout | Each stage independently validated before enabling automatic failover. |

## Validation and handoff for future implementation

- [ ] Run relevant regression tests and `npm run typecheck` in `life-v2`; run `npm test` for shared financial or persistence changes.
- [ ] Run lint and build checks appropriate to changed files. Inspect available formatting tools before prescribing a formatting command; no format script is currently declared.
- [ ] Run Kotlin tests and the release build when Android changes.
- [ ] Verify financial labels and amounts across affected screens and mobile output.
- [ ] For storage changes, document metadata/schema migration, scheduling, retry limits, recovery, rollback, and any remaining single-provider dependencies.
- [ ] Report changed files, test results, unresolved decisions, and rollout requirements. Separate local validation from production migration/deployment.
