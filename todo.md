# Mark bills for coverage from leftover

## Goal and agreed behavior

- [ ] Let the user explicitly mark the current unpaid occurrence of a bill as
      **Cover from leftover** (and unmark it again).
- [ ] Treat a mark as belonging to the bill's current `nextDue` date, not to
      every future recurrence. Paying the bill advances `nextDue` and therefore
      clears the mark; undoing that latest payment restores the occurrence and
      its mark.
- [ ] Continue showing all upcoming/overdue bills for awareness, but subtract
      only marked occurrences from the Spend dashboard's usable leftover.
- [ ] Allow any active bill to be marked, even when it is more than the current
      seven-day “due soon” window away. This supports advice such as “due in 10
      days.”
- [ ] Keep bill reservation virtual: do not change the bank/current balance,
      create an expense, or alter historical Spend totals when a bill is marked.
- [ ] Define the main numbers once and use them everywhere:
  - `rawLeftover`: existing `confidentSpendBuffer(...).amount`.
  - `markedTotal`: MNT estimate of every marked, unpaid occurrence being held.
  - `spendableAfterBills`: `max(0, rawLeftover - markedTotal)`.
  - `shortfall`: `max(0, markedTotal - rawLeftover)`.
  - `zeroSpendDays`: when there is a shortfall, `ceil(shortfall / dailyPlan)`;
    unavailable when the app has no trustworthy positive daily plan.
- [ ] Use “spendable after marked bills” in UI copy so the number is not
      mistaken for the actual account balance.

## Data model and migration

- [ ] Extend `Bill` in
      `life-v2/src/modules/subscriptions/lib/types.ts` with an optional
      occurrence-bound marker (for example `coverFromLeftoverDue: string`).
- [ ] Normalize legacy documents with no marker without changing their data.
- [ ] Validate the marker as an ISO calendar date and ignore/clear it when it no
      longer matches `nextDue`; paused or deleted bills must never reserve money.
- [ ] Preserve the marker needed by `undoPayment` so undoing the latest payment
      can restore both the old due date and its coverage choice. Prefer storing
      the value on the payment snapshot rather than guessing from the new cycle.
- [ ] Keep `subscriptions/data.json` at its existing module-owned path and bump
      its schema version only if the normalization rules require it.

## Reservation and advice calculation

- [ ] Refactor `life-v2/src/modules/subscriptions/lib/advice.ts` so “upcoming”
      and “reserved” are separate concepts:
  - upcoming/overdue counts remain informational;
  - `markedTotal`, `markedCount`, and the marked occurrence list drive coverage;
  - a marked future occurrence is included regardless of the seven-day window;
  - an overdue marked occurrence stays reserved until paid, unmarked, paused, or
    deleted;
  - unmarked bills do not reduce usable leftover.
- [ ] Decide the informational horizon in one named constant (keep seven days
      unless the UI needs a wider “soon” list); do not reuse that horizon to
      decide whether a marked bill reserves money.
- [ ] Calculate each marked bill's `daysUntil`, coverage state, shortfall, and
      zero-spend-day estimate using the Spend buffer's actual stacking
      `dailyPlan`, not the current bank balance or a hard-coded amount.
- [ ] Clamp all money values at zero and round display values using the existing
      money formatters; never present `NaN`, negative spendable money, or a
      negative day count.
- [ ] When multiple bills are marked, calculate the spendable amount from their
      combined total. Also produce per-bill advice in due-date order so the UI
      can explain what is covered first.
- [ ] Define partial coverage deterministically: allocate current leftover to
      marked occurrences by due date, then bill id as a stable tie-breaker.
- [ ] If leftover is unavailable, warnings are muted, the Spend currency is not
      MNT, or a marked foreign bill lacks a current conversion, show coverage as
      unknown instead of claiming that it is covered.
- [ ] Reuse the same calculation in the web dashboard, forecast/Foresee mode,
      `/api/kotlin`, and compact realtime snapshots so the reported spendable
      amount cannot disagree across clients.

## Bills & subscriptions UI

- [ ] Add a clear mark/unmark control to every active bill row in
      `life-v2/src/modules/subscriptions/page.tsx`:
  - unchecked: **Cover from leftover**;
  - checked: **Covered from leftover** with the currently held estimate;
  - disable it for paused bills and explain why;
  - expose bill name, due date, and checked state in the accessible label.
- [ ] Put marked bills first within the existing due-date ordering or add a
      “Marked for coverage” filter so selected bills remain easy to find.
- [ ] Show a compact summary above the list: marked count, marked total, current
      leftover, and spendable after marked bills.
- [ ] Confirm before deleting a marked bill, or explicitly state that deleting
      it releases its reservation.
- [ ] On payment, explain that recording the payment advances the cycle and
      releases this occurrence's reservation; do not create a Spend transaction.
- [ ] Add distinct styles for unmarked upcoming, marked/covered,
      marked/shortfall, overdue, and paused states without relying on color only.

## Spend dashboard commitments card

- [ ] Update `life-v2/src/modules/subscriptions/spend-card.tsx` and its existing
      red/amber Commitments card to focus on marked bills rather than treating
      all bills due within seven days as reserved.
- [ ] For each marked bill, show its name, amount, and friendly due text:
      overdue, due today, due tomorrow, or due in N days.
- [ ] Use outcome-specific guidance:
  - covered with money left: **“Your bill is due in 5 days — spendable after
    marked bills is ₮25,000.”**
  - not covered but achievable: **“Your bill is due in 10 days — 4 zero-spend
    days will cover it.”**
  - not achievable by the due date: show the remaining shortfall and say the
    current zero-spend pace will not cover it in time;
  - covered exactly: say the bill is covered and spendable after bills is ₮0;
  - unknown: ask the user to set/update the spending balance or FX estimate.
- [ ] For several marked bills, lead with the nearest due bill and show the
      combined reserved total plus final spendable amount; do not imply that
      each bill independently has access to the same leftover.
- [ ] Use red only for overdue bills or a shortfall that cannot be recovered by
      the due date; use amber for an actionable zero-spend plan and a non-error
      covered/neutral treatment when all marked bills are already covered.
- [ ] Keep a Manage link to `/subscriptions`, including when no bill is marked,
      and provide an empty-state prompt to mark an upcoming bill.
- [ ] Rename dashboard labels/help text from generic **Safe after bills** to
      **Spendable after marked bills** wherever the explicit reservation is in
      effect (`BalanceHero`, overview metric, Foresee copy, and loading states).
- [ ] Ensure wish and loan suggestions receive `spendableAfterBills`, so money
      reserved for marked bills is not offered to another goal.

## Android/mobile parity

- [ ] Add the occurrence marker and new aggregate/per-bill coverage fields to
      the authenticated mobile snapshot while keeping all additions optional for
      older APK compatibility.
- [ ] Update Kotlin models and `BillCopy`/notification copy to use the
      server-computed `spendableAfterBills`, shortfall, and zero-spend days; do
      not duplicate financial calculations on Android.
- [ ] Only schedule local reminders for the existing active bill schedules;
      marking changes budgeting guidance, not the reminder's due date.
- [ ] Make expanded and compact notifications clearly distinguish raw leftover
      from spendable money after marked bills.
- [ ] Preserve full-snapshot merge behavior: trimmed Pusher events may update
      computed advice but must not erase cached bill schedules or marker state.

## Tests and acceptance checks

- [ ] Add normalization tests for legacy bills, valid markers, stale markers,
      paused bills, malformed dates, payment advancement, and payment undo.
- [ ] Add advice tests for:
  - no marked bills leaves raw leftover unchanged;
  - one marked bill fully covered, exactly covered, and short;
  - a marked bill 10 days away is reserved even though it is outside “due soon”;
  - multiple marked bills use their combined total and stable due-date order;
  - an overdue marked occurrence remains reserved;
  - unmark, pause, payment, and deletion release the reservation;
  - missing balance, warning mute, non-MNT Spend currency, and unavailable FX
    return unknown coverage;
  - zero/absent daily plan never produces infinity or misleading recovery days;
  - zero-spend days greater than days until due produces the urgent shortfall
    message.
- [ ] Add component/copy tests for singular/plural days, today/tomorrow,
      ₮25,000 spendable copy, the 4-zero-spend-days copy, exact coverage, and
      multiple marked bills.
- [ ] Extend mobile snapshot, JSON compatibility, merge, notification, and bill
      reminder tests for the new optional fields and marker behavior.
- [ ] Manually verify marking and unmarking syncs through the shared
      subscriptions store, survives reload, and updates the Spend dashboard
      immediately without adding an expense or changing remaining balance.
- [ ] Manually verify Foresee mode recalculates future coverage without saving
      forecast values back into bill data.
- [ ] Run from `life-v2`: `npm test`, `npm run typecheck`, `npm run lint`, and
      `npm run build`.
- [ ] Run the Android unit tests and confirm an older APK can still decode the
      updated `/api/kotlin` response.

## Documentation and rollout

- [ ] Update `life-v2/src/modules/subscriptions/README.md` with explicit marking,
      occurrence-bound behavior, the coverage formula, copy rules, and the fact
      that reservations do not move money.
- [ ] Update `kotlin-life/README.md` to describe marked-only reservations and
      the new meaning of “After bills.”
- [ ] Deploy the web/API changes before releasing the matching Android build;
      verify old clients safely ignore all new JSON fields during rollout.
