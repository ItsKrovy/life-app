## External rollout follow-up

Priority 7 implementation is complete: the 08:00–08:10 guard, regression tests,
and documentation are updated.
The external scheduler is cron-job.org (confirmed by the user). Its account
configuration still needs the trigger change and production timing verification.
See [the rollout instructions](life-v2/docs/morning-cron-rollout.md).

- [ ] Replace the external scheduler trigger and deploy the guard together;
      verify the first morning run and its financial dates before closing rollout.

## Suggested work sessions

These are ordered work sessions, not a promise that the storage migration can be finished in a few days.

| Session | Focus | Reviewable result |
| --- | --- | --- |
| 1 | Bill rules and remaining coverage fixes | Documented occurrence/payment rules, shared calculation tests, corrected Android guidance. |
| 2 | Save acknowledgement races | Exact-payload tracking and delayed-response/reload regression tests. |
| 3 | Storage inventory and protocol design | Data/writer map, measured baseline, failure protocol, infrastructure and scope decisions. |
| 4 | Reserved Fund specification and first implementation, once rules are settled | One reservation calculation with deduplication and cycle-boundary tests. |
| 5 | Savings daily accrual and monthly-interest labels | Historical balance calculation, clear accrued/forecast/credited amounts, and tax/credit reconciliation tests. |
| Later sessions | Storage replication, backfill, shadow validation, and rollout | Each stage independently validated before enabling automatic failover. |

## Validation and handoff for future implementation

- [ ] Run relevant regression tests and `npm run typecheck` in `life-v2`; run `npm test` for shared financial or persistence changes.
- [ ] Run lint and build checks appropriate to changed files. Inspect available formatting tools before prescribing a formatting command; no format script is currently declared.
- [ ] Run Kotlin tests and the release build when Android changes.
- [ ] Verify financial labels and amounts across affected screens and mobile output.
- [ ] For storage changes, document metadata/schema migration, scheduling, retry limits, recovery, rollback, and any remaining single-provider dependencies.
- [ ] Report changed files, test results, unresolved decisions, and rollout requirements. Separate local validation from production migration/deployment.
