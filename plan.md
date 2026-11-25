# Life for Windows migration plan

Build `desktop-v2` into the native Windows edition of Life. Use C# and .NET 10 WPF for the dashboard, module screens, and settings. The web app, Android app, and WPF app share the existing backend, storage coordinator, and Pusher events. Use the system browser for external destinations such as Steam store pages.

The first milestone is a read-only expenses and heater dashboard. The final cutover requires native workflows, the current Windows background features, and a verified installer, upgrade, and rollback path.

## Phase 1 — Set up the WPF project and inventory the current app

- Build and launch the existing WPF project in Visual Studio or with the .NET 10 SDK on Windows. Add a Windows CI build. Remove tracked Visual Studio state and generated build files from version control, and ignore `.vs/`, `bin/`, `obj/`, and `*.csproj.user` for `desktop-v2`..
- Create the Life window, navigation, dashboard, and settings shell. Use XAML and view models for the UI. Keep HTTP, Pusher, credential storage, and Windows integration separate from view code so each can be exercised with fixtures.
- Inventory the web routes and actions reachable from the current desktop window using the module registry and route files. Record the existing endpoint, document pathname, authentication, and write semantics for each shared workflow. Capture web-only local data, legacy formats, and external browser destinations in the inventory.
- Record current Windows behavior from `desktop/README.md` and the Rust code. Include tray, close-to-tray and explicit quit, single instance, startup, shortcut, notifications, private GitHub updates, and Android remote shutdown. Use existing Rust, Android, and shared fasting fixtures as parity references.

**Done when** a clean Windows checkout builds and launches the WPF shell, and every in-scope workflow has a source reference and a testable acceptance condition.

## Phase 2 — Ship the first live dashboard

- Add connection settings for the Life server and mobile secret. Validate the candidate connection before replacing a working one. Store credentials in Windows Credential Manager, use HTTPS for production, and disable redirects on authenticated requests. Treat server changes and disconnects as new sessions so late responses from the previous connection are discarded.
- Fetch `GET /api/kotlin` with `x-mobile-secret` and an IANA `x-timezone`. Start with `Asia/Ulaanbaatar` for the existing Life calendar. Use the server-provided amounts and calendar date. Show recent expenses, spending totals, and the current scheduled heater state. Handle missing optional data and show loading, empty, stale, unauthorized, and retry states.
- Use the snapshot's realtime config to subscribe to Pusher `spend`. Handle `document-changed` by routing `pathname` to the affected data and deduplicating `operationId`. Debounce bursts and queue a trailing refresh if an event arrives during a read. Preserve the compact `expense-added` event and deduplicate expense IDs across events and snapshots.
- Fetch on startup, Windows resume, manual refresh, and successful Pusher subscription or re-subscription. Reconnect with backoff. Keep storage traffic event-driven and retain the last usable in-memory state during a network failure. Show the last successful sync time in the UI.
- Evaluate scheduled heater state locally between syncs. Keep durable cache data limited to what background behavior needs, such as the heater schedule and expense IDs. Clear connection-scoped cache on disconnect or server change.

**Done when** a web heater edit and an Android-relayed bank SMS appear on the WPF dashboard, duplicate events produce one result, and re-subscription recovers changes missed while disconnected.

## Phase 3 — Port the Windows background features

- Add tray open, settings, refresh, and quit actions. Closing the window hides it while the tray app runs. A second launch focuses the first instance. Start with Windows launches quietly in background mode. Explicit quit releases the tray icon, shortcut, and connections.
- Add the configurable global shortcut, including F16. Validate a replacement before releasing a working binding and surface Windows registration conflicts in settings. Restore the shortcut on startup and support disabling it independently of the Life connection.
- Port Windows notifications, preference toggles, and the test notification. Cover expenses, heater changes, fasting, and the existing document notifications. Baseline expense history on connection, merge live and catch-up IDs, and group catch-up alerts.
- Port heater schedule behavior for overnight and overlapping ranges, repeating cycles, offline use, and resume. Schedule edits establish a fresh baseline. After sleep, report the current changed state once. The tooltip and alerts describe **scheduled** ON/OFF.
- Port fasting reminders using the shared catalog and fixtures. Reconcile the active session on startup, reconnect, resume, and fasting changes. Use a local clock anchored to server time for countdowns, and retain delivered reminder IDs across restart.

**Done when** Windows tray, shortcuts, startup, and notifications work with the main window closed, and sleep/resume, replay, and reconnect match the existing behavior.

## Phase 4 — Build native module screens and edits

Implement one vertical slice at a time, including the screen, its data contract, and sync checks with web and Android wherever each is a consumer. Use the Phase 1 inventory to track route and action coverage.

| Order | Screens and workflows                              | Starting point                                                                                                                                                                                                                         |
| ----- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Spend, Finance, Savings, Subscriptions, and Status | Use snapshot data for available transactions, balances, spending, savings, bills, and heater status. Add authenticated reads and operations for missing workflows, including edits and deletions, summaries, reports, and action logs. |
| 2     | Fasting, Movies, and Korean                        | Use `/api/kotlin?module=fasting`, `/api/kotlin?module=movies`, and `/api/korean/operation`. Preserve fasting session/history rules, movie watchlists, and weekly grade semantics.                                                      |
| 3     | Notes, Gaming, AI, and remaining web routes        | Reuse existing module services and storage paths. Confirm workflow coverage against the inventory, including file or report operations where applicable.                                                                               |

- Reuse server-side validation and calculations. Where a workflow currently requires a web session or only exposes a web server function, add a narrow authenticated API that calls the existing service and preserves its authorization rules. Keep database and coordinator credentials on the server.
- Save shared changes through normal server and coordinator paths. Keep a stable operation ID for each logically identical retry where supported. Extend mutation contracts when a lost response would otherwise make a retry unsafe. Use version checks or the existing endpoint's concurrency mechanism and reconcile conflicts before resubmitting.
- Preserve edits made during in-flight reads or writes. Keep unsaved state and retry status visible, perform trailing saves for subsequent edits, and surface competing changes for reconciliation. Receiving a clean remote snapshot is a read-only operation.
- Commit before emitting `document-changed` with pathname and operation ID. Keep failed deliveries in the coordinator's durable retry queue and acknowledge saves independently of Pusher availability. Keep Pusher payloads small and refresh the affected data through authenticated endpoints. Maintain the existing compact expense event.
- Preserve existing data boundaries. In particular, keep Korean practice answers and heater playground experiments local, retain spend logs and bank transaction history, and keep savings deposits separate from spending-cycle data.

**Done when** every in-scope workflow from Phase 1 has a native screen or a documented external destination, and the cross-platform checks cover edits, deletes, concurrent changes, and lost responses without data loss or duplicate writes.

## Phase 5 — Port Android-to-PC remote shutdown

- Reuse `POST /api/kotlin?module=desktop` and the `desktop/data.json` invalidation. Refresh remote-control state separately from financial data. Keep the feature off by default and store the PC credential separately in Windows Credential Manager.
- Preserve the server-authorized flow. Claim eligible requests, persist consumed IDs, show a 30-second countdown, and support cancellation from Windows settings, the tray, and Android. Require the server's single-use authorization immediately before the fixed, graceful Windows shutdown action.
- Cancel a countdown on sleep, disconnect, server or connection changes, and local disable. Drop expired requests and abandon old countdowns on restart. If the final authorization response is lost, leave Windows running. Store pending result reports for retry on sync.
- Test the command state machine with a fake shutdown executor first. Verify request, cancellation, expiration, duplicate events, network loss, restart, and Android acknowledgments. Run the final Windows shutdown check on a designated test PC.

**Done when** Android can request or cancel shutdown from another network, only the registered PC can execute an authorized request, and an interruption before final authorization leaves Windows running.

## Phase 6 — Package and distribute a private Windows preview

- Publish a self-contained `win-x64` build and package it as a per-user installer. Reuse NSIS if it meets install, uninstall, shortcut, and upgrade requirements. Give WPF its own release tags and update manifest so installed Tauri versions keep selecting compatible artifacts.
- Run build, focused regression tests, packaging, and artifact checks on Windows CI. Verify installer signatures before publishing. For private GitHub updates, store the read-only token in Credential Manager, restrict downloads to the repository release API, verify the installer before launching it, and keep installation user-initiated. Track Windows publisher signing and updater verification separately.
- Document and test a first-run migration. Offer to import compatible settings, such as server, notification choices, startup preference, and shortcut. Validate imported settings, prompt for reconnection if credential reuse is unsuitable, and keep the old app's settings available for rollback. Switch tray and startup ownership explicitly to avoid duplicate alerts and shortcut conflicts. Disable the Tauri PC registration before opting in and registering WPF in Android.
- Test a clean install, preview upgrade, canceled or failed install, uninstall, and rollback on Windows. Perform manual checks with a keyboard, high DPI, light and dark themes, Windows notification permissions, Focus Assist, and sleep/resume.

**Done when** a private preview can be installed, updated, and removed on Windows, and returning to the Tauri build restores normal operation through the documented steps.

## Phase 7 — Make WPF the default Windows release

- Run the release check across web, Android, and the installed WPF app. Exercise Android bank SMS, document writes and deletes, missed events on reconnect, a save during a Pusher outage, concurrent edits, and the Windows background and remote shutdown features. Verify accepted saves remain visible when event delivery is delayed, and that reads leave storage unchanged.
- Verify app-only changes and any required backend or coordinator changes can be deployed in the compatible order. If an endpoint or coordinator path changed, roll out the compatible backend first and verify the existing clients before promoting the Windows release.
- Publish the stable WPF installer with migration instructions. Keep a known-good Tauri installer for rollback. Test switching back with the WPF tray app and startup disabled, including reactivating the original PC registration where needed.
- Retire the Tauri release workflow and build after the WPF release passes the full workflow inventory and the migration and rollback checks. Point repository install and development instructions at `desktop-v2`.

**Done when** the WPF installer is the default Windows download, the three clients share the same accepted data, and the previous installer can still be used for rollback.

## Repository references

- [Cross-platform synchronization rules](AGENTS.md) and [web implementation rules](web/AGENTS.md)
- [WPF project](desktop-v2/desktop-v2.csproj) and [current Windows app](desktop/README.md)
- [Web module registry](web/src/modules/registry.ts), [snapshot and module endpoints](web/src/routes/api/kotlin.ts), and [Korean endpoint](web/src/routes/api/korean/operation.ts)
- [Client synchronization](web/docs/client-sync.md), [Android invalidation routing](mobile/app/src/main/java/life/android/realtime/DocumentSync.kt), and [storage coordinator](storage-coordinator/README.md)
- [Shared fasting fixtures](shared/fasting/fixtures.json) and [current Windows release workflow](.github/workflows/desktop-release.yml)
