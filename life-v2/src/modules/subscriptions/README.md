# Bills & subscriptions

Web module at `/subscriptions`, registered in the hub. Owns `subscriptions/data.json` via `createModuleStore` and the `life:subscriptions-v1` local cache; cloud/local conflicts use the shared copy chooser.

Monthly and yearly bills retain their original billing day through shorter months. Recording a payment advances exactly one cycle so overdue cycles are not silently skipped. Actual payments preserve a name and amount snapshot. Only the latest payment with an unchanged resulting due date can be undone. Deleting a bill preserves history. Pausing retains the unpaid due date and excludes the bill from projections. Autopay is informational; payments are recorded manually and do not create Spend expenses.

Run recurrence and payment tests: `npx tsx --test src/modules/subscriptions/lib/calc.test.ts`.

Spend consumes `billAdvice` from `lib/advice.ts` to reserve unpaid bills through the next seven days, including overdue cycles. The web dashboard and authenticated `/api/kotlin` share that calculation. The mobile API includes active schedules; compact Pusher updates include just bill advice to stay within the event size limit. Missing balances and non-MNT spending currencies report unknown coverage rather than comparing incompatible amounts. Bill reservations affect discretionary advice, not the bank balance or expense ledger.

Android reminders run locally at 8 AM the day before, using the last synced schedule and device timezone. Deploy the updated API and install the matching APK to enable the mobile feature.
