# Morning cron rollout

The server accepts authenticated `GET /api/cj` from 08:00:00 through
08:10:59.999 Asia/Ulaanbaatar (00:00:00 through 00:10:59.999 UTC).
Authentication is unchanged: `x-cron-secret` matches `X_CRON_SECRET`, with
existing Bearer/`CRON_SECRET` support.

## External change still required

The user identified the existing caller as cron-job.org. Its job configuration
is managed in that account and is absent from this repository.
Production rescheduling and deployment have not been performed or verified.
Replace the existing daily trigger with `0 0 * * *` when its scheduler timezone
is UTC, or `0 8 * * *` when it is Asia/Ulaanbaatar. Keep its endpoint and secret
unchanged. Do not add a second scheduler or a Vercel cron schedule.

## Coordinated cutover

1. Record the last successful run's Mongolia calendar date and saved savings
   `accruedThrough`. Select the next Mongolia date D for the first morning run.
2. After the last midnight run, disable the old trigger, deploy the morning
   guard, and enable the replacement trigger before 08:00 on D. If midnight D
   already ran, morning D can safely retry the same completed bank date.
   Otherwise, ensure the last run was D-1 so no bank date is skipped.
3. Verify the first response at 08:00 D, summary calendar date D, FX date D,
   and savings accruedThrough D-1. Retry failed work only within the window.
   Check logs and the next day's run before declaring rollout complete.
4. For rollback, coordinate restoration of both the old server guard and old
   scheduler. Check covered bank dates first; do not skip a date by waiting
   for another midnight. Savings catches up uncovered completed days from the
   saved accumulator using recorded balance and rate history.

## Date attribution and retries

FX refresh/retention and the summary retain the current Mongolia date D.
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

Local regression tests cover local/UTC boundaries, authentication, same-day
savings retries, midnight-to-morning overlap, and next-day continuation. Live
scheduler timing and production persistence remain rollout checks.
