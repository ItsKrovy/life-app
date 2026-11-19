# Switching Spend to TDB SMS

Spend supports TDB's Latin-script MNT receipts with `dansand … orlogo` for income
and `dansnaas -… zarlaga` for outgoing money. The trailing date is `MM.DD.YY`
(`11.15.26` means November 15, 2026). Movement amounts are stored as positive
numbers with a separate direction; bank history retains cents and the exact
reported available balance. No account number is hardcoded.

## Account cutover

Spend currently tracks one bank balance. Before relaying new TDB messages:

1. In Android **Settings → Bank SMS relay → Allowed senders**, replace the old
   bank sender entries with `TDB` and save. Keep any separately desired utility
   sender such as `137004`. Upgrades preserve an explicitly saved sender list;
   the default for an unset list is now `TDB`.
2. If MacroDroid also forwards bank messages, switch its sender filter to `TDB`.
   Forward the complete message and its original receive timestamp to the existing
   `POST /api` endpoint using the existing `x-sms-secret` header. Do not substitute
   upload/retry time for receive time. Use the same timestamp for every retry and
   across both relays if both are enabled.
3. Set **Spend → Settings → Refresh balance → Bank SMS sender** to `TDB`. This
   preference syncs through the existing document/Pusher path, but cannot change
   the phone's local allowlist.
4. Manually start a balance cycle using the current TDB available balance and
   your chosen cycle end date. This archives the prior budget while retaining
   bank receipts, daily balance history, and action logs. Do this before forwarding
   TDB receipts so the switch is not reconciled as missing money in the old
   account. The screenshot's balance is an observation, not a migration command.

Old Golomt receipts remain readable. Do not keep relaying both accounts into this
single-balance budget: the latest SMS sets the observed balance rather than
summing accounts. Existing data and live settings are not migrated by this code
change.

## Classification and cycles

These TDB receipts contain no transaction remarks. Debits enter the `other`
category for manual classification; existing spending rules still apply
while tracking is on. Income never counts as spending. A bank credit of at least
₮2,500,000 dated the 22nd through the 26th opens the monthly Spend cycle if it
hasn't already started. Spend uses the balance reported in the receipt and the
following month's payday, moved to Monday if it falls on a weekend. You can also
start cycles manually, reclassify savings and loan transfers, and confirm bill
payments manually. Remark-free receipts require manual confirmation even when
the amount matches a bill or a reserved payment.

The original receive timestamp distinguishes otherwise identical TDB receipts
on the same day, while repeat deliveries with the same timestamp remain
idempotent. Without a timestamp, deduplication falls back to message text, so
identical receipts can collapse. Existing Golomt receipt keys are unchanged.

## Sync

TDB uses the existing authenticated ingest, durable document writes, action logs,
and Pusher invalidations/compact expense events. Web, Android, and desktop read
the same saved history. Full mobile snapshots include receipts; compact Pusher
events omit history. There is no added polling or separate account document.
