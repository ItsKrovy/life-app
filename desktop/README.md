# Life for Windows

A Tauri 2 desktop window for the existing Life website, plus a native background
worker for heater transitions and live change notifications. The website, Android
app, and desktop app use the same backend. No additional server or database is
required.

## Install and connect

1. Install `Life_<version>_x64-setup.exe` from the Windows release or Actions artifact.
2. Open **Desktop settings**, enter the same `MOBILE_SECRET` used on Android, and
   choose **Connect notifications**. It is validated before saving and stored in
   Windows Credential Manager. The hosted Life window uses the usual website login.
3. Choose the notification types and optionally **Start with Windows**.
4. Use **Test notification** to check your Windows notification settings.
5. For automatic update checks from this private repository, add a fine-grained
   GitHub token with **Contents: Read-only** access to `adiyakhuu67/life-app` in
   **Desktop updates**. The token is kept in Windows Credential Manager and never
   embedded in an installer. Replace it if it expires or is revoked.

Closing a window hides it. The tray icon remains. Left-click opens Life; right-click
offers Life, Desktop settings, Refresh now, and Quit Life. Startup launches quietly
with `--background`. A second launch opens the running instance.

The first local installer is also copied to `desktop/dist/Life-setup.exe`.

In **Desktop settings → Open Life shortcut**, record or type a key combination,
then choose **Save shortcut**. It opens or focuses Life while the app is running
in the tray, without a notification connection. Letters, numbers, punctuation,
navigation, numpad, and F1–F24 keys (including F16) can be combined with Ctrl,
Alt, Shift, and Super (the Windows key). Single keys such as F16 are also accepted.
Windows reserves some combinations; a rejected replacement keeps the current
shortcut. **Disable shortcut** releases it. The setting stays on this PC and
restores at startup; an activation conflict appears in Desktop settings for retry.

## Background behavior

- A Rust timer checks heater transitions independently of the webview and HTTP.
  The tray tooltip shows the current scheduled status. Daily ranges use
  Asia/Ulaanbaatar; repeating cycles use the saved absolute start time. Overlapping
  and overnight ranges match the web app.
- Heater notifications say **scheduled ON/OFF**. There is no hardware sensor or
  power control. The last synchronized schedule is cached and works offline.
- Initial launch and edits to a schedule establish the current state without
  inventing a transition. After sleep, only the current changed state is reported;
  missed transitions are not replayed. A sleeping or shut-down PC cannot deliver
  live alerts.
- The existing `GET /api/kotlin` contract validates `x-mobile-secret`. Full snapshots
  load on saved changes, successful Pusher subscription/reconnection, app startup,
  manual refresh, and resume after a long clock gap. Native networking disables redirects on authenticated requests.
- Pusher `spend / expense-added` events produce expense alerts. ID tracking merges
  full refreshes and live events, grouping catch-up entries into one notification.
  Existing history and duplicate/replayed events do not notify.
- Existing `document-changed` events notify about heater schedules, savings,
  bills, movies, and document-backed Korean data. All accepted document changes have durable
  notification delivery. Snapshot-relevant edits trigger a debounced refresh;
  disconnected channels reconnect with backoff and re-subscription fetches current
  state. There is no periodic storage polling. Its web interface subscribes to the
  same document events and refreshes affected stores.
- The snapshot cache contains the heater schedule, generation timestamp, and
  expense IDs only. Full financial snapshots, credentials, and update tokens are
  not written there. Disconnecting clears the heater/ID cache and mobile secret.
- Windows settings, Focus/Do Not Disturb, and notification permissions control
  whether banners and sounds appear. Tauri notifications work after installation.

## Automatic GitHub releases

`.github/workflows/desktop-release.yml` runs on pushes to `master` that change
`desktop/**` or the desktop workflow itself, plus manual dispatch. Web-only,
Android-only, and coordinator-only pushes do not build the Windows installer.

The first release uses `1.0.0`. Subsequent releases increment the highest successful
`desktop-vMAJOR.MINOR.PATCH` release's patch version. Android versions are separate.
A higher source version or manual `version_name` can start a minor/major release.
All package, Tauri, Cargo, and lockfile versions are updated in the CI checkout;
there are no automated version commits or workflow loops.

Tests, formatting, Clippy, settings UI checks, and installer signing must pass.
The workflow uploads the installer, its updater signature, and `latest.json` to a
draft GitHub release, then publishes it after every upload succeeds. Failed drafts
are retried without advancing the successful version. The updater selects only
published stable `desktop-v…` releases, independent of Android releases and the
repository's general “latest release.”

Before uploading anything, the workflow also verifies the installer and its
signature against the public key embedded in the app. A mismatched signing
secret or damaged installer cannot become a published update.

### One-time signing setup

Before the first workflow run, add this repository Actions secret:

- `TAURI_SIGNING_PRIVATE_KEY`: the **contents** of the private updater signing key.
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: only required if the key has a password.

The key for this first installer was generated outside the repository at:

`/home/adiya/.local/share/life-desktop-build/keys/life-desktop.key`

Its public key is already in `src-tauri/tauri.conf.json`. Use that same private key
for CI so installed copies can trust future releases. Back it up; never commit it.
With GitHub CLI authenticated, configure it from WSL without printing its value:

```bash
gh secret set TAURI_SIGNING_PRIVATE_KEY --repo adiyakhuu67/life-app \
  < /home/adiya/.local/share/life-desktop-build/keys/life-desktop.key
```

Updater signatures verify installers before installation. They are separate from
Windows Authenticode certificates: this installer is not Authenticode-signed and
Windows can show an unknown-publisher warning.

### Desktop updates

Life checks on startup (after 30 seconds) and every six hours when an update token
is configured. A new release produces one update notification per running app
session. **Desktop settings → Install update & restart** downloads the private
GitHub asset, verifies the signature with the embedded public key, then starts the
installer. Save any pending website edits first. Installing is an explicit action;
checks do not close the app or install silently.

The updater uses the GitHub release asset API for both the manifest and installer.
It refuses manifest-selected download URLs outside this repository's asset API,
so the token cannot be sent to an arbitrary download host.

## Development and validation

On Windows, install Rust stable with MSVC, Microsoft C++ Build Tools (Desktop
development with C++), Node 24, and WebView2. Then:

```powershell
cd desktop
npm ci
npm run dev
npm test
npx playwright install chromium
npm run test:ui
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
$env:TAURI_SIGNING_PRIVATE_KEY = 'C:\path\to\life-desktop.key'
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ''
npm run build -- -- --locked
```

Installer: `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`.
`npm run desktop:dev`, `desktop:build`, and `desktop:test` are also available at
the repository root.

The Rust core tests run on Linux as well. Cross-builds require `cargo-xwin`, the
MSVC target, LLVM tools (`clang-cl`, `lld-link`, `llvm-rc`), and NSIS, then
`npm run build:cross -- -- --locked`. Tauri's Linux cross-bundler also looks up
AppIndicator through pkg-config even for a Windows target. Native Windows builds
in Actions avoid those cross-bundling dependencies.

The settings UI tests use disposable fixtures and mocked native commands. They
cover connection settings, secret clearing, error retention, unsaved edits during
status refresh, and update controls. They do not authenticate to production or
write real financial data. Native code is compiled and checked for Windows; live
Windows notification delivery and tray interactions require a Windows desktop
check. The Computer Use tool cannot currently resolve this WSL workspace.

## Native access

Only the bundled `settings` window can invoke native commands. The hosted Life
window has no Tauri capability grants and cannot access saved secrets, startup
settings, update installation, or native HTTP requests. Every command additionally
checks the calling window's label and local origin. The website window remains on
its configured origin.

## Shut down this PC from Android

After connecting notifications, open **Desktop settings → Remote PC shutdown**,
enter a recognizable PC name, and choose **Enable remote shutdown**. It is off
by default and uses a separate random PC credential in Windows Credential Manager.
In the updated Android app, open **Settings → Remote PC shutdown → Refresh PCs**,
choose the PC and confirm **Shut down PC**. Mobile data works; no inbound Windows
ports, VPN, or router forwarding are needed.

Life shows Desktop settings and a notification with a 30-second countdown.
Cancel in Desktop settings, the Life tray menu, or Android before the PC authorizes
shutdown. The Windows call does not force applications closed; unsaved work can
block shutdown. Android reports that Windows accepted the request, not proof of
power-off. The last acknowledgment may be unavailable if Windows exits Life first.

The PC must be awake, online, signed in, and running Life in the tray. Requests
expire after one minute. Sleep, clock gaps, disconnect, changing the server or
notification connection, and local cancellation stop a running countdown. A
restarted app never resumes an old countdown. Disabling takes effect locally even
if the server is unavailable. Disconnecting notifications requires enabling remote
shutdown again after reconnecting. Expired requests are never replayed on resume.

Deploy both the web backend and storage coordinator before installing the new
Windows/Android builds: the shared allowed paths now include `desktop/data.json`.
No extra server, environment secret, or manual database migration is required.
Registration, requests, claims, and results use authenticated
`POST /api/kotlin?module=desktop`. Claims, final execution authorization, and result
reports also require the PC credential. Storage contains its hash only. Commands
are fixed shutdown actions, never shell text.

The coordinator persists each state change before its durable `document-changed`
effect, retaining failed Pusher delivery for retry. Clients fetch authoritative
state on startup, resume, reconnection, and manual refresh. Reads never broadcast
or create command writes. Command events refresh remote controls without fetching
financial snapshots. The PC persists consumed IDs before showing a countdown and
obtains a single-use server authorization immediately before its Windows call.
A lost authorization response fails closed. Result reports remain on disk for
retry on refresh/reconnect; there is no command/storage polling.
