# Cross-platform synchronization

- Consider Pusher whenever a change matters to another device: document edits,
  bank SMS ingestion, deletions, settings, schedules, grades, watchlists, summaries,
  and action logs. Check web, Android, and desktop consumers together.
- Persist the change before broadcasting `document-changed` with its pathname
  and stable operation ID. Coordinator effects must retain delivery failures for
  retry; a successful save must not depend on Pusher being available.
- Use events to refresh affected documents. Debounce bursts, deduplicate repeated
  operation IDs, and preserve edits made during a read or write. Do not publish
  another change for a read, or echo a clean remote copy as a write.
- Refresh on startup, resume, manual retry, and successful subscription/reconnection
  to recover missed events. Do not add routine storage polling when Pusher can
  signal changes. Local clock/countdown timers may continue without network I/O.
- Keep event payloads small. Document invalidations carry identifiers; fetch data
  through authenticated endpoints. Preserve the existing compact expense events
  used for immediate notifications.

Web-specific implementation rules are in `web/AGENTS.md`.
