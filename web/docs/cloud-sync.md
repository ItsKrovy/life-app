# Client synchronization guarantees

Priority 2 implemented locally on 2026-09-26.

`module-store-core.ts` serializes cloud operations for each store instance.
`module-store.ts` supplies the authenticated JSON transport. Savings uses this
same engine with its existing planner transport, cache keys, metadata, migration
marker, and `{ updatedAt, settings }` cloud format.

Local edits still commit immediately. Each actual outgoing request is a detached
JSON snapshot with its local revision captured. Its acknowledgement updates the
base from that snapshot, or the canonical server result. Newer edits remain in
localStorage and dirty; canonical server additions are rebased onto them using
the module's merge rules. Modules without a merge function retain both copies
and ask for conflict resolution if this cannot be reconciled automatically.
`afterSave` receives the accepted snapshot, not the later cache.

Hydration, refresh, pull, pushes, and conflict choices use the same queue. After
a remote read, merging uses the current local cache. Edits stay on the device
until open/resume, reload, manual refresh, or a quarter-hour sync; that sync
saves the latest complete document, including deletions.
A pull now reconciles just like refresh. Explicitly choosing the cloud copy in
the conflict dialog still replaces the local copy.

## Cache and recovery

Existing local/base/sync keys remain valid. An additional `<localKey>:pending`
key stores the exact attempted document before the request. The accepted base
and current local document are separate, so a reload can detect unsaved edits.
A merge checkpoints the observed remote base so that a retry does not add its
balance changes again. A remote snapshot equal to an uncertain pending write
recognizes a committed request whose acknowledgement was lost. If remote changed
again and acceptance cannot be established, the store preserves both copies and
asks for reconciliation rather than replaying an uncertain financial delta.
Successful acceptance or choosing the cloud copy clears pending metadata.

No database schema, provider configuration, scheduler, or deployment is changed
by this work. Clearing browser storage still discards local-only edits. Metadata
uses ordinary localStorage writes, not a multi-key transactional database.

## Boundary with Priority 3

This queue orders operations in one store instance. It cannot serialize other
tabs, devices, SMS handlers, cron workers, or server processes. Current generic
server saves still lack revision comparisons. `updatedAt` is display/merge
metadata, not a server concurrency token. Recognizing equal pending content is
not a replacement for durable operation receipts after arbitrary remote edits.

Priority 3's proposed expected-revision checks, durable operation IDs, canonical
receipts, fencing and atomic replication obligations are documented in
`storage-architecture.md`. They are not implemented by these client fixes.

## Validation

13 regression cases in `src/lib/module-store.test.ts` cover acknowledgement of
revision 10 while revision 11 remains dirty, serialized writes/refresh, edits
during reads, first hydration with and without a remote document, canonical
server merging, failed-save reload/retry, Savings additive balance recovery,
protected pull, deferred edits/deletion, ambiguous remote changes, and conflict choice.
The full web test runner, TypeScript checks, and production build pass. The ESLint
configuration currently supplies no TypeScript rules, so its ignored-file output
is not evidence of TypeScript lint coverage.
