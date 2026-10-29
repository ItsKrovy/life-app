# Fasting

`/fasting`, `/fasting/history`, `/fasting/learn`, `/fasting/settings` run inside the existing Life hub. Windows reuses this UI; Android has a native Compose screen.

An active session's remaining planned duration appears beside the heater status on web/Windows and in Android's existing live totals notification: `Heater is on · DD:HH:MM`. Selecting the web countdown opens Fasting. Ticks use the local clock without storage requests; the web timer pauses while hidden and Android reuses the live totals service's 15-second refresh. Remaining minutes round up and clamp at `00:00:00` when the goal is reached; only an explicit End ends the session. Ended/deleted sessions and pending local endings remove the countdown. Android requires Keep listening, notification permission and the rebuilt APK; it creates no separate fasting status notification.

Choose **Marathon · no duration** when starting or editing a session to track elapsed time without a planned ending. The shared document and native snapshots use `plannedDurationSeconds: null`. Marathon sessions have no goal reminder or progress percentage; their status timer counts elapsed minutes until an explicit End. Timed presets and custom durations remain available. The matching Android and Windows builds are required to read Marathon sessions.

Synchronization is event driven: document changes are debounced/deduplicated through Pusher on web, Android and Windows. Startup, resume, reconnect and manual retry recover missed events; there is no routine document polling. Android fasting changes fetch its document directly without a second dashboard read, unchanged dashboard versions reuse cached fasting history, and successful commands reuse their returned document. Countdown and reminder ticks use the last synchronized state and never fetch storage. Offline reminders can reflect the last known session until a change event or recovery reaches the device.

The authoritative document is `fasting/data.json`. Web uses `createModuleStore` and stable conditional write contexts. Native commands use `/api/kotlin?module=fasting` with mobile authentication, expected generation/revision, a stable operation ID and the original action timestamp. Coordinator receipt lookup resolves a lost acknowledgement before applying a command again. Successful saves enqueue the existing durable `document-changed` effect; no health fields enter Pusher.

The shared `shared/fasting/catalog.json` is imported by web and packaged as an Android asset directly from the same directory. `fixtures.json` is consumed by TypeScript, Kotlin and Rust tests. Guide checkpoints are editorial reading times; goals and actual endings are separate.

Catalog v2 follows nine approximate phases from 0–4 hours through 120–168+ hours, with scientific highlights, practical tips and source notes. An accompanying autophagy explainer distinguishes cellular mechanisms, animal evidence and limited human findings, with a duration/evidence table. Checkpoint hours do not assert biological onset. Suitability, symptom guidance and extended-fast ending advice have their own cards. `extended-ending` serves the End flow so it does not reuse the 72-hour science reading. Windows uses the web content; Android must be rebuilt to bundle the updated catalog.

End is recorded locally before synchronization. Web also retains a separate recorded-ending recovery entry; Android persists its command queue and recorded ending. Incompatible edits require an explicit choice. No automatic merge of active sessions or device-clock winner is used. Check-ins have stable IDs, but concurrent additions currently use explicit reconciliation instead of automatic union.

Reminders are per device. Web alerts require the page to be open. Android uses one approximate OS alarm, confirms remote state before delivering, and schedules the next relevant prompt. Windows uses the running tray process, a persistent delivered ledger, and a server/monotonic time anchor. Neither platform promises alerts while it cannot run or synchronize. Quiet hours apply; backdated sessions do not replay old tips.

## Release gates

Deploy the updated coordinator before web: older coordinators reject this document path and do not expose receipt lookup. The feature refuses to start against a legacy storage backend. Then deploy web and rebuild native clients. Validate real-device reconnect, OS permission, boot, sleep/wake and clock-change behavior before release.

The authored health catalog is explicitly marked `clinical-review-required`. Source checks by a coding agent are not qualified clinical review. Obtain and record that review before production release. No production deployment or health-data mutation is required to run the local tests.

## Verification (2026-10-22)

- Web: typecheck, lint, 232 unit/integration tests and production build passed.
- Browser: four Playwright flows passed: two-client start/read, timeline preview without mutations, zero timer storage reads/writes, offline End/retry, history calendar/delete/undo, multi-day custom goals, light theme/reduced motion at 390px, remote goal conflict with recorded-End recovery, and the unwell check-in End action.
- Coordinator: typecheck, 32 Workers runtime tests and Wrangler dry-run packaging passed. Fasting-specific tests cover concurrent Start, stable receipt replay, durable invalidation retries, malformed sessions and history tombstones.
- Android: 68 Firebase debug unit tests and signed Firebase release APK build passed. The three fasting tests consume shared timing/content fixtures, verify start-zone grouping, and preserve explicit null settings fields. JDK 21 and Linux SDK tools were staged under `/tmp` for this WSL build; a temporary Gradle initialization script resolved the existing signing-key path without changing repository credentials or signing configuration.
- Desktop: 14 Rust tests, release utility tests, settings browser test and Windows-target cross-compilation passed.

Browser tests use isolated authenticated transport fixtures; coordinator runtime tests and the native service integration test exercise the conditional storage/receipt boundaries separately. This does not replace deployment validation or physical Android/Windows notification and sleep/wake checks. No production data was changed or deployment published.

## Catalog v2 verification (2026-10-23)

Web typecheck, 247 unit/integration tests, five fasting browser flows and the production build passed. The browser flow checks phase preview, ketone content, the autophagy evidence table and source access without timer writes, including the existing narrow-layout and symptom-guidance cases. Desktop's 14 Rust tests passed, including shared fixture and reminder-checkpoint parity. Android compiled and all five `FastingParityTest` tests passed using temporary Linux Java 21 and Android build tools, without changing the installed SDK. Android needs a rebuilt app to ship this bundled content.
