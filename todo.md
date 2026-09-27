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
