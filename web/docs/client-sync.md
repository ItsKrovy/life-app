# Client synchronization

Web and Android fetch on open/resume, page reload or explicit refresh, and wall-clock
quarter-hours (:00, :15, :30, :45). Outside those triggers they do not fetch or
check storage health. Browser focus, reconnects, navigation, edits, file actions,
and Pusher events do not trigger document synchronization. Edits persist to
localStorage immediately and remain local until the next allowed sync. A failed
request or an edit during a write does not schedule an automatic follow-up.
Explicit saves, conflict choices, uploads, and bank-SMS submissions still perform
the operation the user requested without starting unrelated document refreshes.

The web shell runs one quarter-hour schedule. Opening or returning to a hidden
app refreshes promptly; overlapping refreshes share document reads and health
checks. Hidden tabs skip scheduled requests. The cloud sync badge sits beside
Blob, Supabase, and Coordinator and reflects all document stores. Its manual
retry refreshes documents and health together. Korean job state refreshes on the
same allowed triggers, with no short-interval polling.

Android uses a wall-clock coroutine and chained one-time WorkManager jobs. Both
finance and Korean learning share the repository's persisted quarter-hour slot
and refresh mutex. Jobs delayed outside the boundary minute skip the request and
schedule the next boundary; there are no catch-up requests. Opening/resuming and
manual refresh fetch current settings. Pusher subscriptions, reconnects, and
change events never fetch snapshots. Expense socket payloads can still update
local notification data without a database request. Delayed expense events
cannot overwrite newer snapshots. Korean screens do not poll running jobs.

Heater status and notification countdowns use the device clock and saved schedule;
their local timers do not fetch data. Replication retries and the morning server
cron are independent of client synchronization. Deploy the web changes and
install the rebuilt Android app to receive the new client schedule.

Document reads and writes use Blob first and Supabase on Blob failure, through
the shared coordinator used by both web and `GET /api/kotlin`. Live mode also
tries and repairs Blob for migrated documents even when
`BOOTSTRAP_PROVIDER=supabase` remains set; skipping Blob is limited to bootstrap
mode. Fallback reads must match the accepted revision, never an older replica.

Client comparisons ignore object key order at every level because Supabase
Postgres `jsonb` reorders keys. Array order and actual values still matter. This
allows pending expenses and lost acknowledgements to recover from Supabase
without false conflicts, duplicated tax, or restoring deleted rows. The header shows
document sync status and offers retry when an edit remains on this device;
provider health alone does not indicate that an edit reached cloud storage.
The earlier key-order storage repair required web/coordinator deployment.
The current client schedule also requires installing the rebuilt Android app.
