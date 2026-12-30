# Quick Commands and Life Inbox

On Android, open **Тохиргоо → Шуурхай команд** and turn on notification commands. Enable the persistent dashboard in Android settings for Life App if it is hidden. Expand the dashboard, tap **Шуурхай команд**, type a command and submit. The app shows feedback on the dashboard and keeps local history under **Шуурхай команд**. Offline submissions keep their original dates and operation IDs. A retry reuses the operation ID. Entering the same command again after submission starts a new operation.

On web, open **Life Inbox** from the navigation or hub search. Its **Шуурхай команд** tab contains the server-driven reference, copyable examples and recent command history. Android and web share the Inbox, its read status and reminder preferences. Android's command toggle, lock screen preference and important notification preference apply to that installation.

## Commands

| Code | Aliases | Examples | Behavior |
| --- | --- | --- | --- |
| 00 | `expense` | `00 12500 food`, `expense 25000 food Lunch with friends` | Records an expense in the current spending currency when tracking is enabled. |
| 01 | `meter` | `01-15.3`, `meter 15.3` | Records a cumulative kWh reading for the submission date. |
| 08 | `bill` | `08 Starlink`, `bill Starlink` | Matches a named bill to an existing expense and records its payment. |
| 11 | `enable`, `enable expense` | `11`, `enable expense` | Enables expense tracking. |
| 12 | `disable`, `disable expense` | `12`, `disable` | Disables expense tracking. |
| 99 | `help`, `commands` | `99`, `help` | Lists the commands available on this server. |

Command names ignore case. For example, `00 - 12500 food`, `00 12500 food`, `00-12500 food` and `EXPENSE 12500 food` are equivalent. Categories can be IDs, display labels or aliases configured in Spend settings. Quote multiword labels when you want to mark the exact end of the category, as in `expense 8500 "Public transport" Return trip`. Text after the category is the note. Amounts support up to two decimal places. Codes 02–04 are reserved. Codes 05–07, 09 and 10 are retired.

The `bill` command uses the full active bill name and requires one eligible expense with the exact MNT amount. For monthly and yearly bills, the expense must fall within three days of the due date and on or before the command’s submission date. The amount includes any applicable discount.

For an **Hourly** refill, send `08 Compute` or `bill Compute` with your bill’s name. The server checks the submission date and the preceding three calendar days, even if a balance update has moved the next refill estimate. For a foreign-currency refill, it uses the latest saved MNT selling rate available as of the submission date. If the actual debit differs or several expenses match, select the expense in Web or WPF. The command never adds an expense.

The expense date becomes the payment date. Each refill is identified by its expense, so two purchases on the same day can be recorded separately. The server adds the configured refill in the service currency once and deducts full hourly charges since the last observation. It updates the next due date, reserves and reminders. A later manual balance supersedes earlier refills. Enter a fresh balance if a past refill has no recorded service amount or uses another currency. On WPF, **Ctrl+K** followed by `08 Compute` or `bill Compute` opens the native expense picker for confirmation.

Use `expense` for an entry you intend to add manually. Quick commands use the tracked account by default. For a payment made elsewhere, enable **Өөр эх үүсвэрээс төлсөн** when adding or editing the expense on Web, Tauri or WPF. This also works after linking a bill. Bank SMS receipts and reported balances remain available while tracking is paused. A manual expense and an automatically recorded bank expense can both exist for the same purchase. A matching amount alone does not establish that they represent the same transaction. Set up the first meter reading in the Electricity module. The meter command checks the existing series for the local submission date, rejects a second reading for that day and uses the module's cumulative-reading validation.

## Inbox and reminders

An actual change from an enable or disable command produces one Inbox message with its effective timestamp, previous state, new state and source. The **Enable tracking** action uses the same command handler and applies only to the pause addressed by the message. Warnings and critical messages are eligible for Android notifications on the separate Life system messages channel. Expense and meter command results appear as dashboard feedback and in command history.

The disabled-tracking reminder is opt-in. Choose a minimum elapsed duration between 1 and 168 hours. The existing morning cron evaluates the condition once daily, so the notification can arrive after the chosen threshold. The reminder is sent once per uninterrupted pause. A legacy pause may first need to be observed during a cron run to establish when to start counting. An already delivered warning remains available as history after tracking resumes.

The Inbox shows up to 150 messages from the past 180 days, paged in groups of 30. The unread count is global across filters. Web command history shows up to 100 recent results within 30 days. It stores command types and results, while Android retains submitted text and pending operations in encrypted app storage for the active connection. When automatic retries finish without a confirmed result, Android offers a manual retry with the same operation ID. Signing out or changing server credentials clears that device's queue and history. Existing storage coordinator receipts and immutable replicas follow the deployment's storage policy, independently of the visible Inbox and command history windows.

## How the pieces fit together

- Android uses a native direct reply action and an explicit, non-exported receiver. WorkManager resumes pending jobs when a network is available. Its only job argument is a random local session identifier. The command and its operation ID stay in the encrypted queue, and workers read credentials from the encrypted store for the active connection.
- `GET /api/kotlin?module=quick-command` returns the catalog and history. `POST` accepts a version, 32-character lowercase hexadecimal operation ID, command, ISO timestamp, IANA timezone and source. It authenticates via the existing mobile secret and uses the **submission** date for expense and electricity entries. Reuse the exact payload on transport retry. Use a fresh operation ID for an intentional new command. The server rejects requests submitted more than 30 days ago.
- `GET /api/kotlin?module=life-inbox` accepts optional `messageModule`, `severity` and `cursor` parameters. `POST` accepts a versioned, validated read-state update, reminder update or predefined message action. The authenticated web uses the same services through TanStack server functions.
- The document coordinator uses conditional commits and durable receipts. A successful mutation records its outcome in the domain commit, so the same command can return the original result even if a subsequent change replaced the document head. The coordinator persists each effects job for retry. Pusher publishes identifiers after persistence. Clients fetch protected data on invalidation and reconcile on startup, resume, manual refresh and reconnection. Storage writes succeed independently of Pusher availability.
- The existing Spend snapshot and invalidations carry the tracking setting to Windows. Native Windows support for the Inbox and command history can use the authenticated endpoints and the same document invalidations.

### Add a command

Add a definition in [the server registry](../web/src/lib/quick-command/registry.server.ts). Assign a stable code and deterministic aliases, describe the syntax and examples, classify its security and side effects, and define a parser, availability check and handler. Keep the code reserved when its handler cannot complete a safe operation. Use a module's existing write service, or extend that service so it can participate in the same conditional commit as the command receipt. Return a localized result from validated inputs. Route any persistent message intent through a durable post-commit effect. Test invalid arguments, concurrent edits and retries after a commit has succeeded. Existing Android clients load the descriptions and examples on refresh.

Reserved commands need an explicit domain rule before activation. Income, savings and heater schedule edits need bounded handlers and clear confirmation.

### Publish a system message from a module

Use the server-side `createSystemMessage` in [the Inbox service](../web/src/modules/life-inbox/lib/inbox.server.ts). For a message caused by a domain mutation, call it from the coordinator effect after the committed change. For a scheduled event, derive the deduplication key from its durable identity and occurrence. A retried producer should pass the same key.

```ts
await createSystemMessage({
  type: "bill-upcoming",
  module: "subscriptions",
  severity: "info",
  title: "Төлбөрийн хугацаа ойртлоо",
  body: "Starlink · ₮94,400",
  deduplicationKey: `bill:starlink:${dueDate}`,
  actions: [{ id: "open-module", module: "subscriptions", label: "Төлбөрүүдийг нээх" }],
});
```

Use module IDs and structured metadata. Keep private values out of push payloads. Add new action IDs and destinations to the server's allowlist with explicit authorization and validation. The Inbox stores data and dispatches registered actions through their existing domain handlers.

## Deployment and delivery

Deploy the storage coordinator first, then the web/API, then the Android APK. The feature uses the existing coordinated storage configuration. New Inbox and command-history paths initialize on first use. Spend still needs its normal coordinator migration, and meter readings use the existing Electricity document. The morning cron retains its existing authorization and schedule. Use a local or staging connection for the checklist below.

The Android process must have an active Pusher connection for immediate live Inbox delivery. The optional listening foreground service can keep that connection alive while allowed by Android. Disconnection, force-stop, OEM battery restrictions and blocked notification permissions can delay or prevent an alert. Stored Inbox messages and read status reconcile when the app connects again. Force-stop can also defer queued WorkManager execution until Android allows the app to run.

Firebase Cloud Messaging is an optional future delivery path. The historical release workflow filename references Firebase App Distribution, while the workflow currently distributes APKs through R2. The Android runtime has no FCM registration or messaging service. With FCM, a device can receive notifications through system services while its ordinary app process is absent, subject to Android permissions, device support and stopped-app restrictions. Future integration would require Firebase Android registration and config for the supported variants, the Google Services configuration and Messaging SDK, an authenticated installation-token registration and revocation flow, and an HTTP v1 sender with server-side credentials. Drive the sender from a durable Inbox effect, send minimal IDs or privacy-safe alert text, and continue reconciling from authenticated storage when the app opens or receives a message-deletion callback. [FCM setup](https://firebase.google.com/docs/cloud-messaging/android/get-started) · [Android delivery behavior](https://firebase.google.com/docs/cloud-messaging/android/receive-messages)

## Manual Android verification

Use a staging server with sample Spend categories and a meter series. Include a Samsung One UI phone and an Android device or emulator on a different platform version. On a clean installation also test with Life App's notification permissions initially denied.

| Scenario | Check |
| --- | --- |
| Expanded dashboard | Enable the existing dashboard and Quick Commands. Expand the notification. Verify balance, heater status and upcoming bills remain visible, and the compact view remains legible. |
| RemoteInput | Tap Quick Command and check the native inline keyboard, paste and send actions. Send `help`, then submit again without opening Life. The field clears and the dashboard remains available. |
| Refresh while typing | Leave a draft open while another device changes Spend and while the heater timer updates. Check the keyboard and draft remain usable, then submit once. |
| Tracking state | Run `disable` twice. Confirm a visible dashboard warning and a single change message. Submit a bank SMS in the staging fixture and verify its receipt and balance remain available. Enable with the Inbox action, then try an old message from an earlier pause after disabling again. |
| Validation | Try an unknown command, invalid amount, ambiguous category and a duplicate or decreasing meter reading. Verify an explanatory result and no additional record. |
| Lock screen | Verify default privacy and that sending while locked is blocked. Enable the lock screen option, test secure screen lock and Android's notification visibility settings. Verify Android unlock is respected and sensitive values remain private. |
| Offline and date boundary | Submit before midnight with airplane mode on. Verify the pending state and restart the app process. Turn connectivity back on after midnight. Verify one write on the original local date. Repeat with a dropped server response and the same operation ID. |
| Process and session changes | Queue offline, sign out or switch to a different server, then reconnect. Verify the old command is cleared and is never sent with the new connection. Try sending from a stale notification action. Repeat with Android force-stop and restart. |
| Inbox and live sync | Mark a message read on web and verify the Android count updates. Mark it unread on Android and refresh/reconnect web. Check module/severity filters, previous pages and a message opening its module. |
| Reminder and channel | Opt in, simulate an elapsed pause with staging fixtures, run the existing cron and verify one warning. Re-run the cron, re-enable tracking and check that no further reminder appears. Toggle the Life system messages channel and Android notification permission independently of dashboard settings. |

Android's direct-reply draft and lock screen behavior depend on the installed version and OEM System UI. [Android direct reply behavior](https://developer.android.com/develop/ui/compose/notifications/create-notification)

## Changed files

### Android

- [mobile/README.md](../mobile/README.md)
- [mobile/app/src/main/AndroidManifest.xml](../mobile/app/src/main/AndroidManifest.xml)
- [mobile/app/src/main/java/life/android/AppContainer.kt](../mobile/app/src/main/java/life/android/AppContainer.kt)
- [mobile/app/src/main/java/life/android/MainActivity.kt](../mobile/app/src/main/java/life/android/MainActivity.kt)
- [mobile/app/src/main/java/life/android/data/LifeRepository.kt](../mobile/app/src/main/java/life/android/data/LifeRepository.kt)
- [mobile/app/src/main/java/life/android/data/Models.kt](../mobile/app/src/main/java/life/android/data/Models.kt)
- [mobile/app/src/main/java/life/android/data/NotifyCopy.kt](../mobile/app/src/main/java/life/android/data/NotifyCopy.kt)
- [mobile/app/src/main/java/life/android/data/PrefsStore.kt](../mobile/app/src/main/java/life/android/data/PrefsStore.kt)
- [mobile/app/src/main/java/life/android/data/SecretStore.kt](../mobile/app/src/main/java/life/android/data/SecretStore.kt)
- [mobile/app/src/main/java/life/android/notify/ExpenseNotifier.kt](../mobile/app/src/main/java/life/android/notify/ExpenseNotifier.kt)
- [mobile/app/src/main/java/life/android/quickcommand/QuickCommandApi.kt](../mobile/app/src/main/java/life/android/quickcommand/QuickCommandApi.kt)
- [mobile/app/src/main/java/life/android/quickcommand/QuickCommandModels.kt](../mobile/app/src/main/java/life/android/quickcommand/QuickCommandModels.kt)
- [mobile/app/src/main/java/life/android/quickcommand/QuickCommandReceiver.kt](../mobile/app/src/main/java/life/android/quickcommand/QuickCommandReceiver.kt)
- [mobile/app/src/main/java/life/android/quickcommand/QuickCommandRepository.kt](../mobile/app/src/main/java/life/android/quickcommand/QuickCommandRepository.kt)
- [mobile/app/src/main/java/life/android/quickcommand/QuickCommandWorker.kt](../mobile/app/src/main/java/life/android/quickcommand/QuickCommandWorker.kt)
- [mobile/app/src/main/java/life/android/quickcommand/SystemMessageNotifier.kt](../mobile/app/src/main/java/life/android/quickcommand/SystemMessageNotifier.kt)
- [mobile/app/src/main/java/life/android/realtime/DocumentSync.kt](../mobile/app/src/main/java/life/android/realtime/DocumentSync.kt)
- [mobile/app/src/main/java/life/android/ui/LifeRoot.kt](../mobile/app/src/main/java/life/android/ui/LifeRoot.kt)
- [mobile/app/src/main/java/life/android/ui/LifeViewModel.kt](../mobile/app/src/main/java/life/android/ui/LifeViewModel.kt)
- [mobile/app/src/main/java/life/android/ui/settings/QuickCommandsScreens.kt](../mobile/app/src/main/java/life/android/ui/settings/QuickCommandsScreens.kt)
- [mobile/app/src/main/java/life/android/ui/settings/SettingsScreen.kt](../mobile/app/src/main/java/life/android/ui/settings/SettingsScreen.kt)
- [mobile/app/src/main/res/layout/notification_compact.xml](../mobile/app/src/main/res/layout/notification_compact.xml)
- [mobile/app/src/main/res/layout/notification_expanded.xml](../mobile/app/src/main/res/layout/notification_expanded.xml)
- [mobile/app/src/main/res/values/strings.xml](../mobile/app/src/main/res/values/strings.xml)
- [mobile/app/src/test/java/life/android/DocumentSyncTest.kt](../mobile/app/src/test/java/life/android/DocumentSyncTest.kt)
- [mobile/app/src/test/java/life/android/NotifyCopyTest.kt](../mobile/app/src/test/java/life/android/NotifyCopyTest.kt)
- [mobile/app/src/test/java/life/android/quickcommand/QuickCommandTest.kt](../mobile/app/src/test/java/life/android/quickcommand/QuickCommandTest.kt)

### Web and mobile API

- [web/src/components/shell/space-navigation.tsx](../web/src/components/shell/space-navigation.tsx)
- [web/src/lib/blob.functions.ts](../web/src/lib/blob.functions.ts)
- [web/src/lib/coordinator-client.ts](../web/src/lib/coordinator-client.ts)
- [web/src/lib/coordinator-new-module.test.ts](../web/src/lib/coordinator-new-module.test.ts)
- [web/src/lib/live-sync.test.ts](../web/src/lib/live-sync.test.ts)
- [web/src/lib/live-sync.ts](../web/src/lib/live-sync.ts)
- [web/src/lib/quick-command/engine.server.ts](../web/src/lib/quick-command/engine.server.ts)
- [web/src/lib/quick-command/expense.server.ts](../web/src/lib/quick-command/expense.server.ts)
- [web/src/lib/quick-command/functions.ts](../web/src/lib/quick-command/functions.ts)
- [web/src/lib/quick-command/history.server.ts](../web/src/lib/quick-command/history.server.ts)
- [web/src/lib/quick-command/http.server.ts](../web/src/lib/quick-command/http.server.ts)
- [web/src/lib/quick-command/mutation.server.ts](../web/src/lib/quick-command/mutation.server.ts)
- [web/src/lib/quick-command/quick-command.test.ts](../web/src/lib/quick-command/quick-command.test.ts)
- [web/src/lib/quick-command/registry.server.ts](../web/src/lib/quick-command/registry.server.ts)
- [web/src/lib/quick-command/tracking.server.ts](../web/src/lib/quick-command/tracking.server.ts)
- [web/src/lib/quick-command/types.ts](../web/src/lib/quick-command/types.ts)
- [web/src/lib/storage-effects.ts](../web/src/lib/storage-effects.ts)
- [web/src/lib/storage-protocol.ts](../web/src/lib/storage-protocol.ts)
- [web/src/modules/electricity/lib/reading-write.server.ts](../web/src/modules/electricity/lib/reading-write.server.ts)
- [web/src/modules/life-inbox/lib/functions.ts](../web/src/modules/life-inbox/lib/functions.ts)
- [web/src/modules/life-inbox/lib/http.server.ts](../web/src/modules/life-inbox/lib/http.server.ts)
- [web/src/modules/life-inbox/lib/inbox.server.ts](../web/src/modules/life-inbox/lib/inbox.server.ts)
- [web/src/modules/life-inbox/lib/inbox.test.ts](../web/src/modules/life-inbox/lib/inbox.test.ts)
- [web/src/modules/life-inbox/lib/mutations.server.ts](../web/src/modules/life-inbox/lib/mutations.server.ts)
- [web/src/modules/life-inbox/lib/tracking.server.ts](../web/src/modules/life-inbox/lib/tracking.server.ts)
- [web/src/modules/life-inbox/lib/types.ts](../web/src/modules/life-inbox/lib/types.ts)
- [web/src/modules/life-inbox/lib/validation.server.ts](../web/src/modules/life-inbox/lib/validation.server.ts)
- [web/src/modules/life-inbox/module.ts](../web/src/modules/life-inbox/module.ts)
- [web/src/modules/life-inbox/page.tsx](../web/src/modules/life-inbox/page.tsx)
- [web/src/modules/registry.ts](../web/src/modules/registry.ts)
- [web/src/modules/spend/components/CategorySettings.tsx](../web/src/modules/spend/components/CategorySettings.tsx)
- [web/src/modules/spend/lib/categories.ts](../web/src/modules/spend/lib/categories.ts)
- [web/src/modules/spend/lib/expense-create.server.ts](../web/src/modules/spend/lib/expense-create.server.ts)
- [web/src/modules/spend/lib/merge.ts](../web/src/modules/spend/lib/merge.ts)
- [web/src/modules/spend/lib/tracking-state.ts](../web/src/modules/spend/lib/tracking-state.ts)
- [web/src/modules/spend/types.ts](../web/src/modules/spend/types.ts)
- [web/src/routes/api/cj.ts](../web/src/routes/api/cj.ts)
- [web/src/routes/api/kotlin.ts](../web/src/routes/api/kotlin.ts)
- [web/tests/life-inbox-ui.spec.ts](../web/tests/life-inbox-ui.spec.ts)

### Storage coordinator

- [storage-coordinator/src/index.ts](../storage-coordinator/src/index.ts)
- [storage-coordinator/test/coordinator.test.ts](../storage-coordinator/test/coordinator.test.ts)

### Documentation

- [docs/quick-commands-and-life-inbox.md](quick-commands-and-life-inbox.md)
- [readme.md](../readme.md)
