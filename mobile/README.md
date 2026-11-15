# My Personal Space for Android

Kotlin client for the My Personal Space hub (spend + compound savings). It shows the same numbers as the web dashboard, live.

It does not log expenses and does not use the website session cookie. Bank-SMS relay is **off by default**; only when you paste `SMS_SECRET` and finish first-launch setup does the app forward bank SMS to `POST /api` (see “Bank SMS relay”).

## What you get

- First-launch setup: you paste `MOBILE_SECRET` once. It is stored in **EncryptedSharedPreferences** (`AES256_GCM`) and sent as `x-mobile-secret`.
- Open/resume from the saved snapshot while refreshing from the server. Also fetch on first setup, explicit refresh, document changes, and Pusher subscription/reconnection.
- Header `x-timezone` is the device IANA zone so “today” rolls over at local 00:00 (same as the web). The server defaults to `Asia/Ulaanbaatar`.
- **Pusher** expense payloads update local notification data. Document changes trigger debounced snapshot refreshes; loaded grades/watchlists refresh only when affected. Successful subscription/reconnection catches up missed changes. There is no disconnected polling fallback.
- Between document events, open/resume, reconnect, and manual refresh, storage synchronization stays idle. Delayed expense events cannot replace newer daily spending values.
- Old periodic/quarter-hour WorkManager jobs are canceled on upgrade. Keep listening maintains Pusher in the background; suspended clients catch up when resumed.
- Heater status and notification countdowns use the device clock and saved schedule; their local timers make no database requests.
- New expenses silently update the existing live totals notification when Keep listening is enabled. The optional in-app expense banner disappears after 3 seconds while the app is visible; new expenses do not create separate system notifications.
- Optional foreground service so the Pusher socket can stay up while the app is backgrounded.
- Screens: Home, tabbed Spend (overview / plan / insights), Activity (live expenses **and** the permanent action log), tabbed Savings, Utility (Korean / Fasting / Movies), and Settings. Utility remembers the last tool you opened; home shortcuts and notifications open the matching Utility tab.
- Deep navy + violet UI aligned with the web hub; green is reserved for positive financial status. Amounts are formatted with `NumberFormat` as `₮1,660,000`.
- Launcher, sign-in, loading, and Settings use the photo from the web favicon. Notifications use only Android's monochrome status icon so their content stays aligned.

Rebuild the APK whenever this app changes. Sideload the **release** APK, not debug — Play Protect treats the shared debug certificate as untrusted.

## Sign a release APK (Play Protect)

Create a keystore once and reuse it for every install/update. Losing it means you cannot update over an existing install.

```bash
cd mobile
cp keystore.properties.example keystore.properties
# edit storePassword and keyPassword in keystore.properties, then:
keytool -genkeypair -v \
  -keystore release.keystore \
  -storetype PKCS12 \
  -keyalg RSA \
  -keysize 4096 \
  -validity 10000 \
  -alias life \
  -dname "CN=Life, O=Personal, C=MN"
```

`keystore.properties` and `release.keystore` are gitignored. Back both up somewhere that is not this repo.

```bash
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
export ANDROID_HOME=/home/adiya/Android/Sdk
./gradlew :app:assembleFirebaseRelease
```

APK: `app/build/outputs/apk/firebase/release/app-firebase-release.apk`

Uninstall the debug build first (`life.android` signed with the Android Debug cert). Android will not update across different signing keys.

## Open in Android Studio

1. Open this folder (`mobile`).
2. Let Gradle sync (JDK 17, Android SDK 35).
3. Run the `app` configuration on a device or emulator.

Or from the command line:

```bash
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
export ANDROID_HOME=/home/adiya/Android/Sdk
./gradlew :app:assembleFirebaseRelease
./gradlew :app:testFirebaseDebugUnitTest
```

The `firebase` variant includes Firebase App Distribution's in-app updater. The
`play` variant intentionally excludes the self-update implementation and is the
variant to use for any future Google Play release.

## Google Play uploads

Build a signed Play App Bundle with a `versionCode` greater than every code
previously uploaded to Play Console. Each new upload needs an unused code;
changing the visible `versionName` alone does not make the code reusable.

```bash
cd mobile
./gradlew :app:bundlePlayRelease -PversionCode=5
```

Bundle: `app/build/outputs/bundle/playRelease/app-play-release.aab`

The local default code is `5`. For later uploads, replace `5` in the command
with the next unused higher code. Rebuild the bundle before uploading it.

## GitHub phone updates

The `Distribute Android APK` workflow runs on pushes to `master` that change
`mobile/**`, or manually. Web-only and coordinator-only changes do not run it.
It increments the highest `android-vMAJOR.MINOR.PATCH` tag's patch version
(for example, `2.0.6` → `2.0.7`) and records a new tag after Firebase upload
succeeds. Failed uploads do not advance the visible version. Manual version
overrides must be greater than the latest tag. Tag pushes do not trigger builds.
It assigns every CI build an increasing Android `versionCode`, signs the
APK with the existing release key, uploads it to Firebase App Distribution, and
saves a copy as a GitHub Actions artifact.

In GitHub, add a repository secret named `FIREBASE_TESTERS` containing the
comma-separated tester email addresses. The workflow uses the signing and
Firebase secrets documented in the repository setup. To publish, open
**Actions → Distribute Android APK → Run workflow** and optionally enter a
visible version such as `2.1.0`.

## First launch

1. Grant notification permission when asked (Android 13+).
2. Paste the server `MOBILE_SECRET` (not the hub login password).
3. A 200 snapshot opens the dashboard. **401** stays on setup with “Wrong secret” and does **not** save. **503/500** shows the server `error` string.

Default server is `https://glpzghoo.vercel.app`. In Settings you can point at `http://10.0.2.2:3000` for an emulator talking to a local hub.

Server presets only edit the URL field; apply with **Save & refresh**. Changing servers requires signing in again. Sign-in offers **Use production server** when a different server is selected. Version 1.2.1 fixes the sign-in crash caused by passing an adaptive launcher icon to Compose's `painterResource`; in-app branding uses a PNG instead.

## API contract

- Local: `http://localhost:3000` (emulator: `http://10.0.2.2:3000`)
- Production: `https://glpzghoo.vercel.app`
- Path: **`GET /api/kotlin`** for the read side. `POST /api` is bank-SMS ingest (`x-sms-secret`) — the app only sends it when the relay is explicitly enabled.

| Condition | Status | Body |
|-----------|--------|------|
| Missing / wrong secret | `401` | `{"error":"unauthorized"}` |
| `MOBILE_SECRET` not set | `503` | `{"error":"MOBILE_SECRET not set"}` |
| `DATABASE_URL` not set | `503` | `{"error":"Database not configured"}` |
| Server failure | `500` | `{"error":"..."}` |
| OK | `200` | snapshot JSON, `version: 1` |

Compare is timing-safe and length-sensitive. `Cache-Control: private, no-store`. Native HTTP has no CORS. Do not add cookies.

Snapshot conventions: camelCase, `ignoreUnknownKeys = true`, calendar days `yyyy-MM-dd`, timestamps ISO-8601, money as JSON numbers. Prefer the precomputed fields (`todayTotal`, `survival.dailySurvival`, `canSpend`, `foresee`, …) over recomputing from `expenses`.

Pusher key is public. Channel is public `spend` (not `private-spend`). Event `expense-added`. Deduplicate by expense `id`. Pusher payload trims history to the latest 20 expenses.

## Out of scope (v1)

Logging expenses, paying self-tax, editing loans/wishes, hub cookie login, and recomputing leftover/survival on device. Trust the snapshot. If a screen needs a field, add it to `GET /api/kotlin` in `web/` — do not approximate it here.

The bank-SMS relay is intentionally thin: it forwards the raw SMS to the same `POST /api` MacroDroid uses. All parsing, dedup, and cycle math stay in `web/` (`src/modules/spend/lib/sms.ts`), so the phone never becomes the source of truth.

Activity → Transactions shows both incoming and outgoing bank receipts from
the full snapshot's `spend.transactions`. Bank receipts join spending rows by
SMS key so a debit appears once. Compact expense events retain the cached
transaction list until the authenticated document refresh; receipt history is
not added to Pusher payloads. Balance lookback uses bank-reported daily records
and shows observation dates when a balance was carried across a quiet day.
Amounts below the bank's SMS threshold may be missing until the next report.

## Bank SMS relay

Replaces MacroDroid’s `POST /api` with the app itself — no third-party app:

1. Manifest receiver `SmsReceiver` handles `android.provider.Telephony.SMS_RECEIVED` (multi-part messages joined) and hands off to a WorkManager job (expedited on Android 12+). The receiver never waits for an upload or reads encrypted credentials on the UI thread. SMS broadcasts can start the app when it is not running; Android may delay the job, including when expedited quota is exhausted. Pending bodies are stored in the app's private, non-backed-up outbox and removed after completion. Network errors, HTTP 429, and server errors retry up to three times with exponential backoff; the server deduplicates repeat uploads.
2. It relays nothing unless **all** hold: the `RECEIVE_SMS` runtime permission, the “Relay bank SMS” toggle (default **off**), a saved `SMS_SECRET`, a completed `MOBILE_SECRET` setup, and a sender on this phone's **Allowed senders** list. On a fresh install the permissions, toggle, and credentials are unset, so nothing can leave the phone. Nonmatching senders are discarded before their bodies enter the outbox. The worker rechecks the current list before each upload, including retries and messages queued before an upgrade.
3. The server dedups identical messages by FNV-1a hash (`smsKey`), so keeping MacroDroid as backup while you switch is safe — post it twice, log it once.

Set it up in **Settings → Bank SMS relay**: review **Allowed senders**, toggle on, grant SMS access when prompted, paste the server’s `SMS_SECRET` (the same value MacroDroid uses), and save. `SMS_SECRET` is stored in EncryptedSharedPreferences, never in the APK or BuildConfig.

The sender list defaults to `TDB` when no list has been saved. Existing saved lists survive upgrades: when switching from Golomt, replace the old bank entries with `TDB` and tap **Save senders**. Retain `137004` if you already relay electricity replies. Enter numbers or alphanumeric sender IDs separated by commas, semicolons, or new lines. Matching uses the full sender, ignoring case, spaces, and punctuation; it never uses substring or phone-number suffix matching. An empty list blocks all SMS uploads.

This list is device-local consent, like the relay toggle: it is not stored in shared documents or published over Pusher. Web and desktop continue receiving the existing persisted document changes and compact expense events for allowed SMS. The web's bank sender setting remains a preference for **Refresh balance**; it cannot expand the phone's allowlist. Inbox selection and the final balance-refresh upload both check the local list. Any separate MacroDroid relay still needs its own sender filter.

TDB's Latin-script `dansand … orlogo` / `dansnaas -… zarlaga` receipts are supported for automatic relay and **Refresh balance**, alongside the older Golomt English format. See [TDB bank switch](../web/docs/tdb-bank-sms.md) for account cutover and manual classification.

## Package

`life.android` · minSdk 26 · targetSdk 35

## Bills and spending advice (1.2)

Deploy the matching web API before the Android build, then refresh the app to sync bills created in the web hub. The optional `bills` snapshot contains active recurring schedules, an optional occurrence-bound `coverFromLeftoverDue` marker, and optional `periodStart` / `periodEnd` dates for the service that payment buys. `spend.billAdvice.next` and each marked bill carry the same dates when the bill has a service period. Older APKs ignore them. Coverage and reminders still follow the due date. `spend.billAdvice` contains server-computed coverage for manually marked occurrences and automatically covers active bills due within ten days, including overdue bills. Its optional `rawLeftover`, `markedTotal`, `spendableAfterBills`, `shortfall`, `zeroSpendDays`, and per-bill `marked` fields keep older APK decoding compatible and prevent Android from duplicating financial calculations. Coverage is unknown when the spending balance is unavailable or muted, Spend is not MNT, or a covered foreign bill lacks a current conversion. Raw balance, reminder schedules, and spending history stay unchanged. Notifications distinguish raw leftover from “Spendable after covered bills,” and wish/loan advice uses that remaining discretionary money.

- **Settings → Bill reminders** defaults on independently of the in-app expense banner and Keep listening. Notifications open Spend. Allow notification permission and **Alarms & reminders** for an exact 8:00 AM reminder the day before, in the phone's current timezone. Without exact-alarm access, Android can delay delivery.
- A daily AlarmManager wake-up works from the last synced schedules, including monthly/yearly recurrence and month-end dates. Reminders deduplicate by bill and due date. A same-day catch-up runs after 8 AM if the phone/app was unavailable at the scheduled time. Paid, paused, and deleted bills stop reminding after sync. Offline edits on another device cannot be known until the next sync.
- Boot, app updates, clock/timezone changes, and exact-alarm permission grants restore scheduling. Clearing the secret or disabling bill reminders cancels reminders. Bill reminder alarms remain local and independent of Pusher or storage refreshes. Full snapshots are cached atomically; trimmed Pusher events preserve schedules but do not reuse stale coverage calculations.
- Bill amounts are estimates; mark a bill paid in the web hub once it clears. Recording a bill payment does not automatically add a Spend transaction, avoiding duplicate bank-SMS expenses.

Validation: `./gradlew :app:testFirebaseDebugUnitTest :app:assembleFirebaseRelease`. Device-level alarm delivery still depends on Android notification settings, exact-alarm access, and the app not being force-stopped.

Bills cards show one stale exchange-rate warning above converted amounts, using the server’s last successful FX refresh status. Install the rebuilt release APK to receive this UI change.

## Heater schedule

Status → Electric heater schedule on the web configures arbitrary daily ON/OFF
ranges in Asia/Ulaanbaatar, including overnight ranges, or a repeating cycle
(default 30 minutes ON / 150 minutes OFF). No heater hardware is controlled.
The mobile snapshot includes `heater`; trimmed expense events retain the last
synced schedule. With Keep listening enabled, the ongoing notification updates
its schedule status locally every 15 seconds. Schedule edits arrive through Pusher, open/resume, or manual refresh. Android may suspend the live connection
while asleep; reopening shows the cached schedule while automatically fetching the latest settings.
Notification permission and the updated APK are required.

Release order: deploy the storage coordinator (new `status/data.json` path), then
the web API, then install the rebuilt APK. The new status document initializes
conditionally; existing finance documents still require their normal migration.

## Korean grades

Record a weekly score, maximum score, and optional notes in the Korean tab. Edit or delete entries in grade history. Scores sync with web using the existing mobile secret. Refresh before retrying if another device changes the grades.

## Remote PC shutdown

In Life for Windows, connect notifications and explicitly enable **Desktop
settings → Remote PC shutdown** with a PC name. In Android, open **Settings →
Remote PC shutdown → Refresh PCs**, select the PC and confirm **Shut down PC**.
The PC must be awake, signed in, online, and running Life in the tray. Mobile data
works through the existing backend. An enabled PC entry is not an online indicator.

Requests expire after one minute; the PC shows a cancelable 30-second countdown.
Use **Cancel** on the phone, in Desktop settings, or in the tray before final
shutdown authorization. Shutdown is graceful, so unsaved work may block it.
“Windows accepted shutdown” is an acknowledgment, not confirmation of power-off.
If a response is lost, refresh before sending another request. Reconfirming while
the request is still valid reuses its original ID; there are no automatic shutdown
retries. Reconnection refreshes command status without replaying expired commands.

This requires the matching web backend, storage coordinator (`desktop/data.json`),
and Windows/Android builds. The phone uses the existing mobile secret; each PC has
its own credential for claiming commands. Pusher carries document invalidations
only. Remote controls refresh on their events, resume, subscription/reconnection,
and manual refresh, without routine storage polling.
