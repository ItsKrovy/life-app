# Client synchronization

Web and Android background sync stays on wall-clock quarter-hours (:00, :15, :30, :45). A browser reload, the storage check, and every edit read or write the database immediately, including between those marks. Pusher change events also refresh the affected documents. Opening or focusing a cached page does not poll. First setup without a cache still downloads data.

The web shell runs one document schedule. Registered stores reconcile remote data without echoing unchanged data back as writes. Pusher `document-changed` events on the existing `spend` channel carry only pathname and operation ID; web clients debounce and refresh the affected documents. The server emits these after accepted coordinator commits or successful legacy document transactions. Failed event delivery is recovered by scheduled synchronization.

Android uses a wall-clock coroutine while alive and chained one-time WorkManager jobs in the background. Both share a persisted slot under the repository's refresh mutex. Android can delay execution while asleep; jobs outside the quarter-hour minute skip the missed poll and target the next boundary. No rapid retries or refresh-on-resume. A closed browser does not run background polling; suspended tabs skip missed ticks.

Heater status uses the saved schedule and device clock on both platforms. The Android notification's local timer never fetches data. Bill estimates refresh when documents sync or bill inputs change; there is no one-minute FX polling. Storage health checks run on quarter-hours or a manual click. That click also reads stored documents. App open and focus still do not poll.

Deploy the web changes and install the rebuilt Android app together to receive `document-changed` events for all modules. Existing `expense-added` notifications remain supported. Replication retries and the morning server cron are independent of client synchronization.
