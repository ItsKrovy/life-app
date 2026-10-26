# Morning cron rollout

`web/vercel.json` schedules authenticated `GET /api/cj` once daily using
`0 0 * * *`. Vercel schedules use UTC: 00:00 UTC is 08:00 Asia/Ulaanbaatar
on the same calendar date (UTC+8).

Vercel Hobby can invoke at any time within the scheduled hour. The server
therefore accepts 08:00:00 through 08:59:59.999 Asia/Ulaanbaatar
(00:00:00 through 00:59:59.999 UTC), independently of the server's timezone.
The free plan cannot guarantee execution precisely at 08:00.
See [Vercel's timing limits](https://vercel.com/docs/cron-jobs/usage-and-pricing)
and [UTC cron expressions](https://vercel.com/docs/cron-jobs#cron-expressions).

## Production setup

The Vercel project's Root Directory is `web`, which contains `vercel.json`.
Set Production `CRON_SECRET` to the existing `X_CRON_SECRET` value. Vercel
sends `Authorization: Bearer <CRON_SECRET>` automatically. If `X_CRON_SECRET`
is retained, both values must match because the handler prefers it. When
neither exists, generate a random secret of at least 16 characters and set
`CRON_SECRET`. Never commit secrets. Legacy `x-cron-secret` remains supported
for manual retries. See [Vercel's authentication setup](https://vercel.com/docs/cron-jobs/manage-cron-jobs#securing-cron-jobs).

The old caller is cron-job.org. Its account configuration is outside this
repository. Disable that job during cutover so only Vercel remains active.
Production environment changes, deployment, and the external job's disablement
must be verified separately; repository configuration alone does not activate
the job. Cron jobs run on production deployments only.

## Coordinated cutover

1. Record the last successful run's Mongolia calendar date and saved savings
   `accruedThrough`. Select the next Mongolia date D for the first morning run.
2. After the last external run, set the Production secret, disable the old
   external trigger, and deploy this configuration before 08:00 on D.
   Verify Settings → Cron Jobs shows `/api/cj` with `0 0 * * *`.
   If D already ran externally, another invocation can safely retry the same
   completed bank date. Otherwise, confirm the last run was D-1.
3. Verify the first response during 08:00–08:59 D, summary calendar date D, FX date D,
   and savings accruedThrough D-1. Retry failed work only within the window.
   Check logs and the next day's run before declaring rollout complete.
4. For rollback, disable Vercel Cron in the dashboard before restoring the
   external trigger. Instant Rollback does not restore cron configuration.
   Keep the caller inside the deployed handler's window and check covered
   bank dates first. Savings catches up uncovered completed days from the saved
   accumulator using recorded balance and rate history.

## Date attribution and retries

FX refresh/retention and the summary retain the current Mongolia date D.
The morning job also records D-1 in `spend/data.json` → `dailyBalances`, using
the last bank SMS dated on or before D-1. It excludes morning transactions on D.
Days without SMS carry the last reported balance and its observation date;
this is a saved bank report, not a fresh bank query. Retrying a recorded day is
a no-op. SMS ingestion also updates these records, repairing affected carried
days when a delayed receipt arrives. The update shares the spend document's
lock/CAS with SMS ingestion so simultaneous deliveries cannot be lost. Balance
snapshot failures are reported separately and do not prevent summary updates.

`bankTransactions` records both credits (including salary) and debits outside
the spending budget. Receipts survive pauses and cycle resets, retain bank
balances with cents, and deduplicate by the existing stable SMS key. New
lookbacks read these saved balances instead of reconstructing old cycle pots.
Older dates without bank history remain unavailable; legacy documents without
any bank receipts still label cycle reconstructions as estimates. Transactions
below the bank's SMS threshold cannot be listed individually; subsequent bank
balance reports include their effect.

Savings retains D-1, including month boundaries. Cycle selection remains based
on existing spend data. The summary is a snapshot at execution time, so morning
activity can naturally appear in it. Savings catches up all completed days after
the saved accruedThrough date. Each day uses the confirmed opening balance and
dated real ledger entries, or reconstructs backwards from current principal for
older saves without an opening balance. Recorded rate changes apply by date;
each month starts a separate accumulator. Unrecorded bank changes still require
reconciliation with the bank.

The endpoint has no global once-per-day execution lock: FX can refresh again
and the summary can be replaced on retries. Savings uses accruedThrough under
modifyDocument to avoid double accrual; FX stores by rate identity, summary
writes replace one document, and logs use stable date/outcome IDs. Preserve
these existing semantics rather than suppressing retries of partial failures.

Local regression tests cover the configured daily schedule, the entire Hobby
invocation hour, local/UTC boundaries, authentication, same-day
savings retries, midnight-to-morning overlap, and next-day continuation. Live
scheduler timing and production persistence remain rollout checks.
