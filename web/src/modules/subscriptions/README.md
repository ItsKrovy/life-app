# Bills & subscriptions

Web module at `/subscriptions`, registered in the hub. Owns `subscriptions/data.json` via `createModuleStore` and the `life:subscriptions-v1` local cache; cloud/local conflicts use the shared copy chooser.

Monthly and yearly bills retain their original billing day through shorter months. Recording a payment advances exactly one cycle so overdue cycles are not silently skipped. Actual payments preserve a name and amount snapshot. Only the latest payment with an unchanged resulting due date can be undone. Deleting a bill preserves history. Pausing retains the unpaid due date and excludes the bill from projections. Autopay is informational. Essential payments record a Spend expense outside the daily limit. Other payments do not create a second expense.

Run recurrence and payment tests: `npx tsx --test src/modules/subscriptions/lib/calc.test.ts`.

## Temporary discounts

The bill editor supports a percentage sale with a start date and duration in
calendar months, or a custom date when full price resumes. A 30% discount for
one month starting November 9 applies to due dates from November 9 through
December 8; December 9 uses the original price. Month ends clamp to the last
day of shorter months. The original amount is always retained.

Discounts are stored with the bill in `subscriptions/data.json` and use the
existing document synchronization path. Pricing is determined by each unpaid
occurrence's due date, so overdue sale occurrences keep their correct price and
future occurrences restore full price without a scheduled write or polling.
Discounts apply in the source currency, rounded to cents before FX conversion.
Payment history retains actual amounts and the discounted conversion receipt;
undo restores the occurrence and its applicable discount.

Budget holds, SMS matching, financial reports and mobile snapshots share the
same calculation. Android reminders receive base and discounted MNT estimates
plus the validity dates, allowing cached future reminders to restore full price.
Compact Pusher events remain unchanged; document events refresh the full snapshot.

## Electricity SMS balances

Link an active monthly MNT bill using **Electricity account code**. Authenticated
SMS uploads from `137004` parse `KOD: <code>,uldegdel: <amount>MNT baina.` or
`tulburiin uldegdelgui baina.`. Positive balances update the matching unpaid
month's amount without recording payment; zero-balance replies preserve the
estimate. Original receive timestamps deduplicate retries and reject older
observations. Paid or different months are never repriced by delayed replies.
The existing subscriptions document invalidations refresh web, Android, and desktop.

See [MacroDroid setup](../../../docs/electricity-sms-macrodroid.md) for the daily
request, receive, and offline upload retry macros. Run electricity tests with
`node --import tsx --test src/modules/subscriptions/lib/electricity.test.ts`.

## Occurrence and arrears rules

The saved `nextDue` is the oldest unpaid occurrence. Every recurrence from that
date remains payable until recorded as paid; there is no inferred debt before
that cursor and no automatic forgiveness when today passes a deadline. One
confirmed payment settles exactly one occurrence (the actual amount can differ
from the estimate; partial-payment tracking is not supported). Its identity is
`JSON.stringify([billId, dueDate])`, shared by payments and reservations. Legacy
payments derive that identity from their existing fields. Retained payments are
excluded from projections even if a stale schedule cursor still points to them.
Undo restores only the most recent unchanged occurrence.

There is no per-occurrence skip/cancel operation: no missing record is treated
as a skip. Pause retains the cursor and temporarily excludes the schedule;
resume brings its unpaid recurrences back. Explicitly editing the due date
resets the schedule cursor, and deleting a bill removes its projected schedule
while retaining payments. Neither action creates a payment. These remain
explicit user actions, never automatic arrears cleanup.

Totals, reservations, and server mobile advice use the same unpaid occurrence
expansion. Automatic commitments include every overdue occurrence and every one
due through ten days ahead, capped at the active cycle end, except essentials a priced Reserved Fund already
holds; a manual hold adds the current occurrence once. Due-soon
totals include arrears and are unknown when any included FX estimate is missing.
Month-end and leap-day anchors, including custom service periods, advance from
the original day rather than a clamped February date.

Recovery first clears any existing overspending deficit, then funds commitments
in due-date order. It uses only the recorded active balance, capped by remaining
cash and the days after today through the cycle end (inclusive). It cannot
borrow a later cycle's income. An absent daily plan or funding window means
unknown recovery; an already missed unfunded deadline is a known failure.
Estimates assume a constant daily plan and no additional discretionary spending.
Android displays the server result for every commitment and never reconstructs
coverage calculations locally.

## Reserved Fund and additional commitments

Reserved Fund holds unpaid essential bills due on or before the inclusive
end of the active recorded Spend cycle, and that amount is kept out of the
planning balance the same way payday keep is. Mark a bill essential when it
is mandatory, such as electricity or internet. Entertainment bills are not
held, and their charges count toward the daily spending limit. The cycle is `[spendFrom, endDate]`;
the next cycle begins the following day, so a bill due on `endDate` belongs to
the current fund. Arrears before `spendFrom` remain payable and are included.
Before a cycle exists, the fund is explicitly unavailable rather than falling
back to a calendar month.

Reserved Fund and bill commitments are separate. Once the fund can price its
essentials, those occurrences leave the commitment list: the hold is already
out of the balance, so commitments do not track them again. Commitments then
track the other bills. That is every non-essential due within ten days,
including overdue occurrences, plus a manual cover, plus an essential the
current fund has not taken yet (no cycle or an estimate the fund cannot price). Ten-day and manual sets are unioned by
stable occurrence identity. Bills due after the active cycle end are excluded from automatic and manual
commitments, due-soon totals, and coverage until the next cycle. Paused and deleted bills are
excluded. Editing a due date moves the projected occurrence. There is no
separate cancellation or partial-payment state: recording a payment settles
one full occurrence, while its actual recorded amount may differ from the
estimate.

`required`, `funded`, and `shortfall` describe only Reserved Fund. `markedTotal`
is the commitment total, which excludes a priced fund. `additionalCommitments`
matches that total while a fund price exists. `rawLeftover` is the confident
Spend buffer after Savings, legacy paid transfers, payday keep, the essential hold, and
recorded expenses have already affected the planning pot.
`spendableAfterBills` subtracts commitments once and does not subtract the
fund again. Missing FX makes the relevant totals incomplete; it is never
converted to zero. An unpriced essential stays in commitments so spendable
stays unknown.

Recording an essential payment advances the bill, draws the reserved fund, and
records or reclassifies a Spend expense that stays out of the daily spending
limit, daily averages, and recovery calculations. This applies to recorded
balance cycles and default daily budgets. The cash still leaves the cycle
balance. A bank debit whose remarks
name the essential bill does the same and does not create a second expense.
A non-essential payment only advances the bill; its bank charge remains a
normal expense inside the spending limit.

Bills have an optional **Remarks** field, separate from notes. A debit SMS whose
bank remarks contain that text (ignoring case and repeated whitespace) records
one payment for the bill's oldest unpaid occurrence. This works for essential
and non-essential bills, including `MONPAPOS`, even while Spend tracking is off
or the cycle has ended. Paused bills are excluded. When multiple configured
remarks match, the closest estimated MNT amount wins; equal amounts prefer the
nearest due date, then the earlier due date and bill ID. Foreign bills use
their MNT conversion; unavailable estimates rank after known amounts.

Configured remarks take precedence over automatic guesses. Bills with no
configured remarks keep the existing essential-bill name match or unique exact
amount match within three days of the due date. A configured bill does not use
those guesses when its remarks differ. Essential matches draw the reserve;
ordinary non-essential matches stay in spending, and non-essential `MONPAPOS`
matches retain loan accounting. Duplicate SMS deliveries do not pay another
occurrence. Both saved documents use the existing Pusher invalidations so web,
Android, and desktop refresh their bills and balances.

## Manual and automatic coverage

An active bill can be explicitly marked **Cover from leftover**. The marker is
bound to that bill's current `nextDue` occurrence. Recording payment snapshots
the marker, advances the cycle, and clears the live reservation; undoing the
latest payment restores both the due date and its marker. Changing the due date,
pausing, or deleting the bill also releases it.

The Spend calculation is shared by the dashboard, Foresee mode, `/api/kotlin`,
and realtime snapshots:

- `rawLeftover` is `confidentSpendBuffer(...).amount`.
- `markedTotal` is the combined current MNT estimate of held unpaid occurrences.
- `spendableAfterBills = max(0, rawLeftover - markedTotal)`.
- `shortfall = max(0, markedTotal - rawLeftover)`.
- `zeroSpendDays = ceil((shortfall + recoveryDeficit) / dailyPlan)` only with a trustworthy positive
  stacking plan. This is the required time, not a promise: each deadline must
  also fit the recorded funding window and remaining cash.

Manually marked occurrences reserve regardless of distance, unless the priced
fund already holds that essential occurrence. Active occurrences due within
ten days, including overdue bills, are marked for coverage automatically,
except essentials the fund already holds. Multiple marks are allocated by due
date, then bill id. Coverage is unknown if Spend warnings are muted, Spend is
not MNT, the buffer is unavailable, or a covered foreign bill lacks an FX
estimate. Copy must say **spendable after commitments**, never imply that
this is the bank balance. The essential hold is removed from the planning
balance. An essential charge draws that hold and is omitted from the daily
spending limit. It still reduces cash left in the cycle. Other bill charges
stay inside the limit and, when they are commitments, reduce spendable money.

## Service period

A bill can say which stretch of service the current payment buys. Presets derive
that stretch from the due date: it starts on the due date, ends the day before
the due date, covers the calendar month or year of the due date, or covers the
previous calendar month or year. Custom dates describe this occurrence and
repeat on the same days next cycle, clamping short months the same way the due
date does. Recording a payment stores the period it covered and, for custom
dates, shifts the rule forward one cycle. Undoing that payment restores the
previous rule.

Commitments show the period beside the due date. The leftover reservation still
uses the due date, so a service period never moves, splits, or releases held
money. New utility and phone bills suggest the previous calendar month; home
bills suggest the calendar month of the due date; other bills suggest a period
that starts on the due date. Existing bills stay unset until you choose one.

Spend consumes `billAdvice` from `lib/advice.ts`. Only essential bills are held from the balance. Bill commitments track the other bills, and a manual cover can still include a later bill the fund has not taken. The web dashboard and authenticated `/api/kotlin` share that calculation. The mobile API includes active schedules; compact Pusher updates include just bill advice to stay within the event size limit. Missing balances and non-MNT spending currencies report unknown coverage rather than comparing incompatible amounts.

Android reminders run locally at 8 AM the day before, using the last synced schedule and device timezone. Deploy the updated API and install the matching APK to enable the mobile feature.

## Foreign currency estimates

Bills store their original `amount` and `currency` (legacy bills default to MNT). The backend exchange-rate service calls Golomt's undocumented `/api/exchange?date=YYYYMMDD` endpoint and deliberately uses `non_cash_sell` for electronic/card payment estimates. USD and the other supported fiat currencies are fetched together; XAU/XAG are excluded. MNT is the billing currency; coverage against a non-MNT Spend balance remains unknown.

The existing idempotent `ensureSchema` setup creates `exchange_rates` automatically on first database access; Drizzle's schema also includes it for `npm run db:push`. The equivalent SQL is in `drizzle/0001_exchange_rates.sql`. No bill data rewrite is required. The composite primary key (source, target, rate type, provider, date) makes refreshes upserts. Rates use PostgreSQL numeric; conversion multiplies decimal values using integer arithmetic and rounds once to two monetary decimals. Display totals follow existing number-based budgeting conventions.

Vercel Cron calls `GET /api/cj` once daily via `web/vercel.json` (`0 0 * * *` UTC). Hobby can invoke anywhere during 08:00–08:59 Asia/Ulaanbaatar (00:00–00:59 UTC on the same date), and the handler accepts that full hour. Set Production `CRON_SECRET` to the existing `X_CRON_SECRET` value for Vercel's Bearer authentication, and disable the old external scheduler during cutover; see [morning cron rollout](../../../docs/morning-cron-rollout.md). Legacy `x-cron-secret` remains supported. FX refresh runs independently of summary generation; failures are logged and return an error while summary generation still proceeds. Each run also deletes `exchange_rates` rows strictly older than seven calendar days, retaining the cutoff date itself. HTTP, timeout, JSON and validation failures never replace saved rates. Each rate's `fetchedAt` advances only when valid rates commit successfully; an attempt never counts as a successful refresh. Missing optional currencies retain their previous rows, and missing USD rejects the refresh.

Server projections use latest stored rates on page/widget/dashboard loads and mobile snapshots. Missing rates trigger an immediate fetch, with no need to wait for cron. Ordinary reads reuse stored rates. Open web views request updated estimates every minute. A single contextual banner appears above estimates when the oldest required currency's successful refresh/rate date predates today in Mongolia; it disappears on the next successful refresh/read. Missing rates show unavailable estimates, never an original foreign amount mislabeled as MNT. The mobile API sends MNT schedules with original/conversion metadata, omits unavailable schedules, and withholds coverage advice when rates are missing. The updated Android Home and Spend cards render the same server-provided warning; older APKs ignore the additional status metadata.

Recording a payment freezes the displayed conversion metadata alongside the manually confirmed actual MNT amount. Later FX updates only affect projections; they do not rewrite bills, payments, or Spend transactions. These are budgeting estimates: actual card settlement can differ due to card-network timing, fees, and bank settlement rules.

Run `npm test` for mocked parsing, precision, failures, idempotence, timestamp, history and warning coverage. Automated tests do not call Golomt.
