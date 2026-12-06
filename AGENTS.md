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

# Desktop-v2 builds

After every change to `desktop-v2`, build the Release solution from the
repository root with the Windows .NET 10 SDK. Before handing off the work,
use `desktop-v2/installer/package.ps1` to create the x64 installer and its
SHA-256 file in `desktop-v2/dist`. When no version is specified, use the
next patch version to preserve earlier installers.

```powershell
dotnet build desktop-v2/desktop-v2.slnx -c Release
```

# Isolated Windows testing in Hyper-V

- Use the dedicated Windows 11 VM for Windows pilot installs and development
  acceptance. Carry forward completed WPF and Tauri authentication, session
  persistence and updater evidence. Keep the old `LifeSecurityV2Pilot` account
  until VM acceptance passes.
- Keep the HTTPS issuer and hub in the WSL pilot. For Pusher, launch a named
  `--realtime` pilot with a separate app in a cluster distinct from production.
  Run `python3 security-v2/development/hyper-v/pusher-relay.py ws-<test-cluster>.pusher.com`
  in WSL while using the VM. The relay checks the hostname and preserves
  end-to-end TLS with Pusher.
- Use `python3 security-v2/development/hyper-v/stage.py --help` to stage the
  accepted installer inventory, public signing certificate and active pilot CA.
  Pass the owner-only test Pusher configuration on WSL. The output bundle
  contains only verified installers, public trust material and setup scripts.
- Run the staged `configure-host.ps1 -VmName '<Windows test VM>'` in elevated
  Windows PowerShell. Use `-Inspect` to inventory Hyper-V. The script attaches
  the VM to a dedicated internal switch and transfers the bundle to
  `C:\LifeAppLab` with Hyper-V Guest Services. Use `Copy-VMFile` for subsequent
  verified artifacts. Keep the VM on its isolated switch without a gateway,
  DNS, NAT, shared drives or clipboard redirection.
- In the VM console, run `C:\LifeAppLab\setup-guest.ps1` as administrator. It
  maps the guest's `localhost:8790` and `localhost:8791` to the pinned WSL
  issuer and hub, verifies certificate and installer fingerprints, checks
  isolation and installs the pilots. The trust entries belong to the guest
  user running the pilots. Keep production resources and credentials out of
  the VM.
- After the guest reports readiness, run the staged `configure-host.ps1` with
  the same `-VmName` and `-Checkpoint` from the elevated host shell before
  signing in. Keep `Life App Windows pilot - clean baseline` for future tests.
  On reuse, start the WSL services and recheck guest TLS and network isolation.
  Run native Pusher delivery, reconnect and revocation against fictional
  documents with a surviving test subscriber.

# Security V2 development

Use the synthetic HTTPS pilot and fixtures in `security-v2` for authentication,
vault, financial, and sync work. Start them with
`npm --prefix security-v2 run pilot -- review`. Use a new pilot name for a fresh
account. Use the fixture SMS commands in `docs/security-v2-review.md` to reproduce
financial cases. Keep test credentials and private data outside Git.

Run synthetic financial work on Linux or WSL with Bubblewrap and Linux user
namespaces enabled. Run `npm --prefix security-v2 run test:isolation` before using
changed pilot code. The launcher requires a loopback-only network, separate
mount and process namespaces, an owner-only runtime, independent
local data and authority databases, generated credentials, and a source copy
without dotenv files. Keep the checkout, host home directory, provider sockets,
and credentials outside the sandbox mounts. It checks the actual PostgreSQL target and verifies HTTPS
pilot identity before an SMS fixture is submitted. Preserve these controls if
changing how tests, migration rehearsals, or pilot builds run. Normal Web
development can explicitly use production. Keep synthetic work out of that
process. Vite's `envDir` setting alone does not control Nitro's dotenv loader.
See [the December 5 incident](docs/security-v2-incident-2026-12-05.md).

Never ask the owner to enter production passwords, Secret Keys, session grants,
or vault and recovery keys in chat. Investigate production through approved,
privacy-safe diagnostics such as status codes, event counts and synthetic
reproduction. Treat real balance encryption, legacy retirement, and production
authentication deployment as separately approved operations.

Keep automated Vercel deployments disabled for the Security V2 development
branch. Publish checkpoints to that branch only after verifying its GitHub and
Vercel triggers and scanning the outgoing commits for credentials and real data.
Keep real Google identity acceptance separate from the synthetic financial
pilot. The Web OAuth audience is a public ID. Keep downloaded OAuth JSON out of
Git and verify the Android package and effective signing certificate on each
distribution channel. Use the existing GitHub Actions signing and publishing configuration for the
personal release. Keep signing keys and credentials out of Git, chat, and
build outputs. See the [acceptance checkpoint](docs/security-v2-final-integration.md)
and [personal release checklist](docs/life-v3.0.0-release-plan.md).
