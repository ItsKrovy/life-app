# Todo

## Priority 1: Trustworthy bill coverage and recovery planning

Prioritize this before adding another tracker: Spend uses bill reservations to report money available to spend, so optimistic coverage advice can directly mislead daily decisions.

- [x] Share future saving capacity across bills in due-date order. Recovery days for each bill include the shortfalls of earlier commitments; two bills cannot both claim the same future savings.
- [x] Check every held bill's deadline in the web guidance, including when the first bill is already funded. Distinguish missing daily-plan information from an unaffordable deadline.
- [x] Label the card “Bill commitments” rather than implying all bills are covered, and show unavailable FX estimates explicitly.
- [x] Add regression tests for shared deadlines, staggered deadlines, missing FX, missing daily plans, and misleading combined guidance. Verified with `npm test` and `npm run typecheck`.
- [ ] Reconcile overdue recurring occurrences: `billAdvice` counts each recurrence in `dueSoonTotal`, but reserves only the next unpaid occurrence per bill. Define whether arrears accumulate, then make totals, reservations, and payment reconciliation agree. Cover month-end and annual leap-day recurrence cases.
- [ ] Update Android `BillCopy` to inspect every commitment's deadline instead of using the first bill to describe the combined shortfall; add Kotlin regression tests and rebuild the release APK. The shared server calculation is corrected, but existing Android copy still needs this change.
- [ ] Make clear that recovery assumes a constant daily plan and no additional spending; test how guidance should behave when a funding window ends before a bill's deadline.

## Priority 2: Protect edits during cloud synchronization

Inspection of `createModuleStore` found asynchronous saves that mark the current cache as the synced base rather than the exact saved payload. A newer edit made during a save can therefore be treated as already synced.

- [ ] Track the exact acknowledged payload and serialize/coalesce writes. Add delayed-response tests proving that edits during a save survive, failed writes stay dirty, and stale responses cannot mark newer edits synced.
