# Client synchronization

Web and Android background sync stays on wall-clock quarter-hours (:00, :15, :30, :45). Web first visits, reloads, reopening/focusing the app, reconnecting, and page navigation fetch current documents promptly. Every data edit also requests synchronization, including between scheduled checks. File uploads, exports to cloud storage, and deletions request sync too. Pusher change events refresh the affected documents. Android fetches on first setup, resume, and explicit refresh.

The web shell runs one document schedule and coalesces foreground and action requests. Overlapping refreshes share in-flight reads and health checks. Edits during an active foreground sync request a follow-up pass. Registered stores reconcile remote data without echoing unchanged data back as writes. Pusher `document-changed` events on the existing `spend` channel carry only pathname and operation ID; web clients debounce and refresh the affected documents. The server emits these after accepted coordinator commits or successful legacy document transactions. Failed event delivery is recovered by scheduled synchronization.

Android uses a wall-clock coroutine while alive and chained one-time WorkManager jobs in the background. Both share a persisted slot under the repository's refresh mutex. Android can delay execution while asleep; jobs outside the quarter-hour minute skip the missed poll and target the next boundary. Opening/resuming fetches current settings automatically. Successful Pusher subscription, including reconnects, fetches a full snapshot to recover missed changes. Live change bursts share a refresh; changes received during that refresh queue a follow-up without cancelling the active request. Delayed expense events cannot overwrite a newer snapshot. No rapid fallback polling. A closed browser does not run background polling; suspended tabs skip missed ticks.

Heater status uses the saved schedule and device clock on both platforms. The Android notification's local timer never fetches data. Bill estimates refresh when documents sync or bill inputs change; there is no one-minute FX polling. Storage health checks run alongside document sync on open, resume, reload, reconnect, navigation, edits, quarter-hours, and a manual click. The initial badge shows “Checking…” until the request returns.

Deploy the web changes and install the rebuilt Android app together to receive `document-changed` events for all modules. Existing `expense-added` notifications remain supported. Replication retries and the morning server cron are independent of client synchronization.

Document reads and writes use Blob first and Supabase on Blob failure, through
the shared coordinator used by both web and `GET /api/kotlin`. Live mode also
tries and repairs Blob for migrated documents even when
`BOOTSTRAP_PROVIDER=supabase` remains set; skipping Blob is limited to bootstrap
mode. Fallback reads must match the accepted revision, never an older replica.

Client comparisons ignore object key order at every level because Supabase
Postgres `jsonb` reorders keys. Array order and actual values still matter. This
allows pending expenses and lost acknowledgements to recover from Supabase
without false conflicts, duplicated tax, or restoring deleted rows. Spend shows
its document sync status and offers retry when an edit remains on this device;
provider health alone does not indicate that an edit reached cloud storage.
These fixes require deploying web and the coordinator; no Android rebuild is
needed for this storage repair.
