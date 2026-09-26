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
