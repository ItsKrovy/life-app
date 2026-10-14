# Client synchronization

Web, Android, and desktop use Pusher document events instead of periodic storage
polling. Fetch current data on open/resume, explicit refresh, and successful
subscription/reconnection to recover changes missed while disconnected. Local
heater, calendar, and notification timers continue without storage requests.

Web edits update localStorage immediately and save after a 500 ms debounce.
Unchanged values do not save. Edits made during a write receive a trailing save;
failed writes retain their operation IDs and local edits for reconnect or manual
retry. Conflict choices still require reconciliation rather than overwriting.

Each accepted coordinator commit durably enqueues its effects, including document
invalidations, deletions, settings, schedules, summaries, logs, grades, and movies.
Notification failures retry through the existing alarm backlog. Spend effects
retain idempotent action-log appends and compact expense notification payloads.
Reads never publish an invalidation. Pusher carries pathname and operation ID;
authenticated endpoints return document contents.

Clients debounce bursts and deduplicate operation IDs. Web refreshes only named
stores. Android refreshes the main snapshot for relevant document changes and
refreshes loaded Korean/movie repositories only when those documents change.
Desktop refreshes its native snapshot for spend, logs, savings, subscriptions, and
heater changes; its web interface also uses the web document subscriptions.
Events arriving during a read get a trailing refresh. Re-subscription catches up
missed events. There is no quarter-hour schedule or disconnected polling fallback.
Android cancels old WorkManager refresh jobs on upgrade; the old worker class is
retained only to retire already-persisted jobs without fetching.

A connected desktop tray process or Android Keep listening service can receive
background events. Suspended/closed clients fetch current state when resumed;
Pusher is not a persistent event history. If live updates are unavailable, cached
data remains usable and open/resume/manual refresh still fetch current data.

Document writes still stage and verify Blob first, with Supabase fallback and
independent durable replication. For reads, the coordinator serves its current
accepted head after verifying that revision. This is not an old document cached
for a day: every request reads the latest authoritative head, and every commit
records the new revision's successful read-back verification atomically.
Verification survives eviction. After 24 hours, the next read rechecks the current
replica and retains existing fallback/repair behavior. Overlapping checks share
one read; a commit during a check cannot return or mark an obsolete revision.

The provider badge checks during synchronization at most once per hour; manual
retry forces an immediate health check. Simultaneous module hydration shares its
coordinator preflight. There are no health-only polling timers.

Client comparisons ignore object key order because Postgres jsonb reorders keys.
Array order and actual values still matter, preserving expense deduplication,
acknowledgement recovery, and deletions. Deploy both web and coordinator changes
and install rebuilt Android/Windows clients for the complete behavior change.
