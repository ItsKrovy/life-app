# Client synchronization

Web and Android synchronize at wall-clock quarter-hours (:00, :15, :30, :45), on explicit edits/manual refresh, and on Pusher change events. Opening or focusing an app with cached data does not read the database. First setup without a cache still downloads data.

The web shell runs one document schedule. Registered stores reconcile remote data without echoing unchanged data back as writes. Pusher `document-changed` events on the existing `spend` channel carry only pathname and operation ID; web clients debounce and refresh the affected documents. The server emits these after accepted coordinator commits or successful legacy document transactions. Failed event delivery is recovered by scheduled synchronization.

Android uses a wall-clock coroutine while alive and chained one-time WorkManager jobs in the background. Both share a persisted slot under the repository's refresh mutex. Android can delay execution while asleep; jobs outside the quarter-hour minute skip the missed poll and target the next boundary. No rapid retries or refresh-on-resume. A closed browser does not run background polling; suspended tabs skip missed ticks.

Heater status uses the saved schedule and device clock on both platforms. The Android notification's local timer never fetches data. Bill estimates are cached across web reloads and refreshed after synchronization or changed bill inputs; there is no one-minute FX polling. Storage health checks run on quarter-hours or a manual click, not on app open/focus.

Deploy the web changes and install the rebuilt Android app together to receive `document-changed` events for all modules. Existing `expense-added` notifications remain supported. Replication retries and the morning server cron are independent of client synchronization.
