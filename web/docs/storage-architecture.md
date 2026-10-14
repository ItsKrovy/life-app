# Priority 3 storage architecture checkpoint

> Implementation update (2026-09-27): the independent Durable Object coordinator,
> app integration, replica endpoint, alarms, and guarded migration CLI now exist.
> Use [storage-setup.md](storage-setup.md) for the current protocol operations and
> exact cutover commands. The design checkpoint below is historical; statements
> that implementation has not begun no longer describe the code. Production
> migration, deployed benchmarks, and full Blob catch-up remain rollout gates.

> Optimization update (2026-10-14): verified current heads are served directly
> from durable coordinator storage, with replica rechecks on the first read after
> 24 hours. Writes remain Blob-first with read-back verification. All document
> commits durably deliver Pusher invalidations; clients sync on changes and
> reconnection instead of quarter-hour polling. See [client-sync.md](client-sync.md).

Date: 2026-09-26. Status: proposed, not implemented or deployed.

## Decision to make

The requested behavior is Blob-first document storage, automatic replication to
Supabase, and safe fallback when either provider is unavailable. Neither a browser
queue nor two independent conditional writes can establish a single commit order
across those providers during a partition.

Choose one of these explicit alternatives before routing production traffic:

| Alternative | Normal write | Supabase outage | Blob outage | Consequence |
| --- | --- | --- | --- | --- |
| A. Independent durable commit coordinator | Stage an immutable object in Blob, then commit its revision and recoverable payload/intent through the coordinator | Continue through coordinator + Blob | Continue through coordinator + Supabase | Preserves the requested provider preference but adds a third durable service, operating cost, latency, and its own availability dependency |
| B. Supabase commit authority, Blob read replica | Commit document and replication outbox in one Postgres transaction | Retain local edits; no new remote commits; cached reads must be labelled stale unless freshness can be proven | Continue through Supabase | Simplest extension of current transactions, but **changes the requested Blob-first write and independent-failover goals** |
| C. Blob authority with conditional writes | Commit using Blob ETag conditions | Continue in Blob with durable repair intent | No promotion unless the old authority can be fenced and latest state recovered | Two providers alone do not deliver the requested automatic write failover |

For this personal app, B is the lower-complexity recommendation if its reduced
availability is acceptable. A is the candidate when independent provider outage
writes are required. No additional service has been selected, provisioned, or
priced; selecting A requires validating a service that can atomically commit a
head, operation receipt, recoverable payload, and retry obligation independently
of both providers. Do not turn a volatile distributed lock into that authority.

## Repository inventory

All paths below are relative to `web`. This inventories source, not production
records or deployed credentials. Current authoritative documents are in Postgres;
legacy function names and `source: "blob"` do not indicate Vercel Blob access.

| Reader/writer | Documents or storage | Required protocol participation |
| --- | --- | --- |
| `src/lib/module-store.ts`, `blob.functions.ts` | Spend, subscriptions, logs, summary; template/future module documents | Web reads and conditional writes; canonical accepted snapshot returned |
| `src/modules/savings/lib/planner-store.ts`, `blob.functions.ts` | `state/planner.json`, legacy `{ updatedAt, settings }` envelope | Same protocol while preserving planner envelope and normalization |
| `src/modules/spend/lib/spend-blob.ts` | `spend/data.json` | Direct load and save helper must route through authority even if a save helper currently has no caller |
| `src/modules/spend/lib/sms-ingest.ts`, routes `api/index.ts`, `api/kotlin.ts` | Spend mutations; savings reads; log appends | Preserve locked SMS deduplication; operation receipt and effects must survive retries |
| `src/modules/spend/lib/action-log-blob.ts` | `spend/logs.json` | Both whole-document saves and locked appends participate; preserve append-only union |
| `src/modules/spend/lib/summary-blob.ts`, `src/routes/api/cj.ts` | `spend/summary.json`, logs; spend reads | Conditional summary writes, stable scheduled-operation identity, durable effects |
| `src/routes/api/kotlin.ts`, `src/modules/spend/lib/realtime.ts` | Spend, savings, subscriptions, summary/log snapshots | Read only current revisions; document consistency is not a transaction spanning all modules |
| `src/modules/spend/lib/refresh-balance.functions.ts` | Spend reads and log append | Participate in current reads and idempotent effects |
| `src/modules/savings/lib/planner-blob.ts`, `src/modules/subscriptions/lib/blob.ts` | Planner and subscriptions | Replace direct database-only reads with authority-aware reads |
| `src/lib/blob.functions.ts`, `src/routes/api/blob/download.ts` | Uploaded files, JSON snapshots, exports, list/download/delete | Excluded from first document phase; remain Postgres-backed |
| `src/lib/fx/repository.ts` | `exchange_rates` SQL table | Excluded initially; mobile calculations/cron can still depend on Postgres availability |
| `src/lib/db/storage.ts`, `src/lib/db/client.ts`, `src/lib/db/schema.ts` | All persistence primitives/schema | Prevent unconditional write bypass; migration updates must include bootstrap SQL as well as Drizzle schema |
| `scripts/migrate-blob-to-supabase.ts` | All legacy Blob documents/files; optional Blob deletion | Maintenance-only bypass must be disabled during cutover; never run its delete mode for this rollout |

Initial implementation scope: the five active documents (`spend/data.json`,
`spend/summary.json`, `spend/logs.json`, `state/planner.json`,
`subscriptions/data.json`) plus documents from registered future modules.
Document tombstones are in scope; binary files and FX history are not. This is
**document failover**, not full-backend failover. Keep module path allowlists and
session/SMS/mobile/cron authentication in front of storage routing. A user-level
401/403 must never trigger alternate-provider access.

Scope settled during implementation preparation on 2026-09-26: uploaded files,
snapshots and exports continue using the existing Postgres file table; FX history
continues using `exchange_rates`. They are not replicated by this phase. Future
module documents must explicitly join the protocol before their replicas can be
served. Existing envelope formats remain unchanged. This scope decision does not
select A or B; the commit-authority decision is still required before implementation.

## Verified capabilities and remaining checks

- Official [Blob documentation](https://vercel.com/docs/vercel-blob) describes
  ETag `ifMatch` conditional writes. These protect one Blob object, not a commit
  spanning Blob and Postgres.
- The [SDK reference](https://vercel.com/docs/vercel-blob/using-blob-sdk) describes
  private reads with `useCache: false`, and conditional-operation failures.
  The locally installed SDK types expose `ifMatch`, `etag`, and
  `BlobPreconditionFailedError`. Use immutable revision objects for replicas and
  origin reads when resolving mutable metadata. Do not infer freshness from a CDN
  response, object timestamp, or a successful health probe.
- [Blob usage and pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing)
  distinguishes operation classes and plan limits. Limits can make access
  unavailable. Read and write capability must be tracked separately. Account
  plan, region, quota headroom, and actual error behavior remain unverified.
- [Supabase connection guidance](https://supabase.com/docs/guides/database/connecting-to-postgres)
  explains transaction pooling constraints. Current `modifyDocument` uses a
  transaction advisory lock, while generic `saveDocument` bypasses that lock.
  All writes must use the same transactional revision protocol. Keep lock scope
  inside the transaction; no network calls while holding the lock.
- The existing external scheduler calls `/api/cj`, which only permits its 08:00–08:10 Asia/Ulaanbaatar
  window. No scheduler deployment configuration was found in the repository.
  Replication needs a separate authenticated worker endpoint and external schedule;
  do not reuse this once-daily window or add a Vercel cron schedule. Provider cron
  limits are documented in [Vercel's scheduler reference](https://vercel.com/docs/cron-jobs/usage-and-pricing),
  but that is not evidence about the existing external scheduler.

Live provider latency, private-store mode, credential health, data counts,
replication state, runtime limits, and scheduler reachability have not been
verified. No production financial payloads were inspected for this checkpoint.

## Proposed protocol (A, with B substitution stated explicitly)

Use one authoritative record per document:

```
pathname, authorityGeneration, revision, payloadHash, deleted,
canonicalPayloadOrDurableRecoveryReference, lastOperationId
```

Maintain operation receipts keyed by `(pathname, operationId)` with a request hash
and the canonical accepted result; and durable provider obligations with target
revision/hash, status, attempts, nextAttemptAt, and lease fencing token. The
operation receipt, head, recovery data, and obligations commit atomically.
For B these records and the document live in one Postgres transaction. For A they
live in the independently selected coordinator. A pointer only to an unavailable
provider cannot satisfy recovery; store the payload or a recovery copy outside
that failed provider.

1. Clients persist a stable operation ID and exact outgoing request before sending.
   Include expected revision/generation. On retry, the same ID and request hash
   return the existing receipt. Reusing an ID for different content is rejected.
2. The server authenticates and validates ownership/path. A stale expected revision
   produces a typed conflict containing the current authorized snapshot/revision.
   The client rebases with its three-way merge and submits a new operation; retain
   subsequent edits as dirty. Never overwrite unconditionally on conflict.
3. For A, stage an immutable Blob object identified by document/generation/revision
   and operation ID. If Blob cannot accept a write, stage in Supabase instead.
   Staging is not a commit and must not be served as current.
4. Atomically compare the authority's expected generation/revision, record the
   canonical payload and receipt, advance the head, and enqueue provider repairs.
   A rejected compare leaves an orphan staged object eligible for later cleanup.
   Old workers can write immutable objects but cannot advance the authoritative
   head or report an acknowledgement with an obsolete generation.
5. Return `durablyAccepted` only after this atomic commit. Return `replicated` only
   when both verified copies match that committed revision/hash. `savedLocally`
   remains the browser's status before remote acceptance. Include the canonical
   document, revision, generation, and operation ID in the response.
6. For B replace steps 3–4 with one Postgres document/receipt/outbox transaction;
   upload the Blob replica afterwards. This does not provide Blob-first writes.
7. The worker claims due obligations with an expiring fenced lease, copies immutable
   revisions, verifies hashes, and advances replica metadata only if its revision
   is still applicable. Older worker completion must never regress the replica
   watermark. A lost response repeats the same obligation safely.
8. Readers obtain the current head from the authority, then prefer the verified
   Blob object for exactly that revision. If absent/unavailable, use a verified
   Supabase copy or reconstruct from the authority's recovery payload. If none is
   provably current, return unavailable or explicitly stale read-only content.

Initially, every current read consults the authority. Removing that lookup needs
an independently proven invalidation/lease protocol and is not part of this
proposal. In B that means a Supabase metadata read, so a Blob latency benefit is
unproven. Immutable payload caching can reduce bytes without proving currentness.

Post-commit logs, Pusher notifications, and other effects must be represented by
durable effect intents with stable IDs. An effect failure must not turn an
already committed financial write into an ambiguous failure or duplicate effect.
Operation-receipt retention must cover the supported offline retry horizon;
expired IDs are explicitly rejected for reconciliation rather than treated as
new writes. Versioned deletion tombstones remain until every replica and supported
client generation has crossed their retention boundary.

## Failure examples and retry policy

| Event | Required outcome |
| --- | --- |
| Blob holds revision 43; Supabase only 42 | Blob outage cannot serve 42 as current. Recover 43 from the independent authority or report unavailable. B already has accepted revision 43 in Supabase. |
| Two devices submit expected revision 42 | One commit becomes 43; the other gets a revision conflict and rebases. |
| Write committed but response lost | Retry operation ID returns its canonical receipt, even after another operation becomes 44. |
| Old worker finishes revision 42 after 43 | Immutable 42 may exist, but current head/watermark cannot regress. |
| Blob returns quota/rate-limit/service errors | Back off appropriately, track read/write capability independently, and use the current authorized fallback. |
| Blob credentials invalid | Record provider configuration failure; do not loop or bypass application authorization. |
| Coordinator unavailable | No new commits or authority promotion. Preserve browser edits. Never elect another authority based on a timeout. |
| Blob healthy again | Drain repairs, verify current revision/hash and tombstones, then restore preference. |
| Worker crashes after upload but before acknowledgement | Lease expires; next worker verifies/repeats the same immutable upload and completes the obligation. |

Proposed healthy-operation target: 99% of accepted documents replicated within
60 seconds; alert when oldest pending work exceeds five minutes. These are design
targets, not measured guarantees. Run the external worker at least every 30
seconds, with a bounded request budget and batch size. Retry transient failures
at approximately 5s, 15s, 30s, then exponential delays capped at five minutes,
with jitter and provider `Retry-After` where available. Schedule coarseness limits
actual timing. After immediate attempts are exhausted, leave the obligation
pending durably. Credential/quota failures need operator visibility and slower
probes. Request completion hooks may accelerate work but cannot replace polling.

Log operation ID, path, generation/revision, provider, failure category, retry
count and lag; omit payloads and credentials. Ordinary successful fallback stays
quiet; failed saving, unprovable currentness, and conflicts need UI feedback.

## Migration, validation, and rollback gates

1. Add version/operation/effect metadata with compatibility reads while retaining
   Postgres as authority. Backfill existing rows as revision zero transactionally.
   Keep financial envelopes unchanged. Audit every inventory writer before enabling
   rejection of legacy unversioned writes. Upgrade Android mutation requests to
   stable operation IDs; do not silently accept bypassing old writers.
2. Verify protocol with concurrent browser/SMS/cron requests, repeated IDs,
   ambiguous timeout receipts, stale authority generations, and worker leases.
3. In a separate staging namespace, seed synthetic small/medium/large documents
   and measure p50/p95/p99 reads and writes from the deployed app region, including
   authority lookup, private Blob origin/CDN behavior, serialization, and replication.
   Compare request counts/cost and warm/cold latency. Do not use localhost timing
   or public static-file latency to select the production architecture.
4. Inventory production stores read-only; establish the authoritative baseline.
   Backfill into new replica keys, recording revisions, hashes and tombstones.
   Capture all writes through the durable backlog during backfill; recheck counts,
   hashes, pending effects, and lag before read routing changes.
5. Shadow-read and compare canonical hashes without replacing user responses.
   Inject outages, stale caches, divergent equal revisions, corrupt responses,
   missing replicas, and failures at every commit/replication boundary in staging.
6. Enable document reads gradually, then test the chosen outage contract. Keep FX,
   file downloads and excluded endpoints visibly outside that contract.
7. Rollback changes provider preference only after verifying the destination's
   current revisions. Retain receipts, tombstones and obligations; do not revert
   to old unconditional writers or delete Blob data. Changing authority requires
   a fenced generation transition and reconciliation, not an environment toggle.

The design is ready for the A/B decision. Provider integration, production
benchmarks, coordinator selection (A), external worker setup, data migration,
shadow validation, and rollout remain open. No full storage migration or safe
automatic failover is claimed by this document.
