# Life App — Repository Instructions

## Windows WPF is the highest implementation priority

Treat `desktop-v2` as the highest-priority Life client for every new feature, bug fix, and other product implementation. Include the corresponding WPF work in the same changeset, even when the request starts with Web, Android, Tauri, or a backend service. Exclude WPF only when the user explicitly asks to exclude it.

- Inspect the native WPF entry points and plan the WPF change first. Implement and verify it before treating the work on other clients as complete. Shared API, storage, or synchronization prerequisites may be implemented first when WPF depends on them.
- When WPF lacks the feature, screen, workflow, or integration, implement the missing native support as part of the task. For a bug in a capability WPF lacks, implement the corrected behavior in WPF. Reuse shared contracts and business rules where available.
- Follow [Local testing and release builds](#local-testing-and-release-builds) for WPF verification. If a concrete blocker prevents WPF implementation or verification, report the blocker and the remaining WPF work, and leave the task incomplete.

## Documentation and README maintenance

Documentation is part of every implementation task. A change is not complete until the affected documentation has been updated.

### Platform-specific READMEs

Whenever a change affects a platform, service, or subsystem, update its corresponding README in the same changeset.

| Component           | Documentation                   |
| ------------------- | ------------------------------- |
| Web                 | `web/README.md`                 |
| Android             | `mobile/README.md`              |
| Windows WPF         | `desktop-v2/README.md`          |
| Windows Tauri       | `desktop/README.md`             |
| Storage coordinator | `storage-coordinator/README.md` |
| Security V2         | `security-v2/README.md`         |

For cross-platform changes, update every affected platform's README, not only the README of the platform where the implementation began.

This requirement applies to:

- New, changed, or removed features.
- User interface and workflow changes.
- Authentication, authorization, and security changes.
- API endpoints, request formats, and response contracts.
- Synchronization, Pusher events, caching, and offline behavior.
- Financial calculations and business rules.
- Storage schemas, migrations, and document paths.
- Build commands, dependencies, SDK requirements, and testing procedures.
- Deployment, installation, release, and update mechanisms.
- Configuration, environment variables, and permissions.
- Bug fixes, internal implementation changes, and changes to existing limitations.

Update the relevant existing sections rather than appending repetitive change summaries. Document internal changes under the appropriate architecture, development, or testing section.

Remove obsolete instructions, deprecated workflows, outdated limitations, and descriptions of behavior that no longer exists.

When a change supersedes information in `docs/` or a platform-specific documentation directory, update those documents as well.

### Documentation accuracy

Treat the current implementation as the source of truth.

Before updating documentation:

- Inspect the relevant implementation, configuration, tests, and release information.
- Check whether an existing statement is still accurate.
- Distinguish implemented behavior, released functionality, verified production behavior, planned work, and historical decisions.
- Do not describe released functionality as experimental, staging-only, beta, or unimplemented without evidence.
- Do not describe passing local tests as proof of successful production deployment.
- Do not claim that a security feature is independently audited unless such an audit has actually occurred.
- Do not silently change technical requirements, financial values, security policies, or operational behavior while rewriting documentation.

Historical architecture documents, incident reports, and acceptance records may retain their original findings. Clearly identify them as historical and link to the current implementation or operational guidance.

Security V2 authentication was introduced in the stable Life v3.0.0 release. Do not confuse the production authentication implementation with the isolated Security V2 testing laboratory. Financial data encryption, legacy credential retirement, and independent security review have separate implementation and verification requirements.

### Documentation language

Write and maintain platform-specific READMEs in natural, professional Mongolian.

Use clear Mongolian sentences that are understandable to a native speaker familiar with software development. Avoid literal machine translation and unnecessary translation of established technical terminology.

Keep the following unchanged:

- Source code and commands.
- File paths and filenames.
- API endpoints and HTTP methods.
- Environment variables.
- JSON properties and identifiers.
- Product, framework, library, and protocol names.
- Error codes and exact error messages.
- Version numbers and configuration values.
- URLs and Markdown link destinations.

Keep recognizable technical terms in English when translating them would make the documentation less clear.

Use terminology consistently across platforms:

| English             | Mongolian documentation        |
| ------------------- | ------------------------------ |
| Storage             | Өгөгдөл хадгалалт              |
| Savings             | Хуримтлал                      |
| Bank deposit        | Хадгаламж                      |
| Spending / Expenses | Зарлага                        |
| Balance             | Үлдэгдэл                       |
| Transaction         | Гүйлгээ                        |
| Synchronization     | Синк хийх                      |
| Settings            | Тохиргоо                       |
| Notification        | Мэдэгдэл                       |
| Authentication      | Нэвтрэлтийн баталгаажуулалт    |
| Authorization       | Хандалтын эрхийн шалгалт       |
| Remote shutdown     | Компьютерыг алсаас унтраах     |
| System tray         | Системийн тавиур (system tray) |
| Repository          | Репозитори                     |
| Deployment          | Байршуулалт                    |
| Migration           | Өгөгдөл шилжүүлэх              |
| Replication         | Өгөгдөл хуулбарлах             |
| Recovery            | Сэргээх                        |
| Diagnostics         | Оношилгоо                      |
| Secret Key          | Secret Key                     |
| Snapshot            | Snapshot                       |
| Workflow            | Workflow                       |
| Endpoint            | Endpoint                       |
| Cloudflare Worker   | Cloudflare Worker              |
| Durable Object      | Durable Object                 |

Avoid mistranslations such as:

- Translating software storage or repositories as bank deposits.
- Translating Cloudflare Worker as a human employee.
- Translating Durable Object literally.
- Translating deployment as advertising.
- Translating GitHub Actions interface labels when the actual interface is in English.
- Translating established technical identifiers into invented Mongolian words.

Use the exact current UI labels when documenting navigation and user actions.

When revising an existing translation, consult the original English version in Git history if necessary. Preserve newer implementation changes rather than restoring outdated documentation.

Keep agent instructions, including `AGENTS.md`, in clear technical English.

Never include credentials, private keys, real financial records, session tokens, recovery codes, or sensitive diagnostic output in documentation.

### Documentation completion check

Before handing off any implementation:

1. Identify every affected platform and subsystem.
2. Update each affected README.
3. Update related operational and architecture documentation where necessary.
4. Remove or clearly identify superseded instructions.
5. Verify that commands, paths, configuration values, and UI labels match the implementation.
6. Include the documentation changes in the final change summary.

A code change without its corresponding README update is incomplete.

## Cross-platform synchronization

Treat Life as a connected multi-platform system rather than a collection of independent applications.

- Consider Pusher whenever a change matters to another device: document edits, bank SMS ingestion, deletions, settings, schedules, watchlists, summaries, and action logs. Check Web, Android, WPF, and Tauri consumers together.
- Persist changes before broadcasting `document-changed` with the document pathname and stable operation ID.
- Coordinator effects must retain failed deliveries for retry. A successful save must not depend on Pusher availability.
- Use events to refresh affected documents. Debounce bursts, deduplicate repeated operation IDs, and preserve edits made during a read or write.
- Do not publish another change event for a read or echo an unchanged remote copy as a local write.
- Refresh on startup, resume, manual retry, and successful subscription or reconnection to recover missed events.
- Do not introduce routine storage polling when Pusher can signal changes.
- Local clocks, countdowns, and schedule calculations may continue without network requests.
- Keep event payloads small. Document invalidations carry identifiers; retrieve document contents through authenticated endpoints.
- Preserve supported compact expense events used for immediate notifications, subject to the current authorization and data-minimization requirements.
- Do not expose private financial information through public Pusher channels.
- Preserve compatibility across supported client versions when changing document schemas, events, and API contracts.
- When introducing a cross-platform capability, implement WPF support under the priority rule above. Inspect the other clients and either implement their support or explicitly document their platform-specific availability.

Update the READMEs of all affected clients and services when synchronization behavior changes.

Web-specific implementation rules are in `web/AGENTS.md`.

## Local testing and release builds

Across all platforms, leave release builds, packaging, signing, and distribution to GitHub Actions or the platform's configured deployment workflow. Do not produce local builds or installers for the user unless they explicitly request them. Ordinary handoffs do not require release artifacts or a release workflow run.

Run relevant tests for each affected platform. Agents may build locally in Debug or Release and generate test packages when useful for testing, debugging, or verification. For example, an installer or updater test may require a local installer. A successful compilation alone does not establish functional acceptance.

### Desktop-v2 builds

When a local WPF build is useful for verification, use the Windows .NET 10 SDK from the repository root. Use Node.js 24 to bundle the shared workspace calculations first. These commands build the solution and run the Release fixtures.

```powershell
npm ci --prefix shared --ignore-scripts
npm run build --prefix shared
npm test --prefix shared
dotnet build desktop-v2/desktop-v2.slnx -c Release
dotnet run --project desktop-v2/Tests/Life.Tests.csproj -c Release --no-build
```

Only run `desktop-v2/installer/package.ps1` when a test needs an installer or the user explicitly requests one. For a requested local x64 installer, use the next patch version unless specified otherwise and verify the installer and SHA-256 file in `desktop-v2/dist`. Local packaging does not authorize publishing a production release.

## Isolated Windows testing in Hyper-V

Use the dedicated Windows 11 VM for Windows pilot installations and development acceptance.

- Carry forward completed WPF and Tauri authentication, session persistence, and updater evidence. Re-run affected checks when changes invalidate existing evidence.
- Keep the old `LifeSecurityV2Pilot` account until VM acceptance passes.
- Keep the HTTPS issuer and hub in the WSL pilot.
- For Pusher testing, launch a named `--realtime` pilot using a separate Pusher app in a cluster distinct from production.

Run the Pusher relay in WSL while using the VM:

```bash
python3 security-v2/development/hyper-v/pusher-relay.py ws-<test-cluster>.pusher.com
```

The relay checks the hostname and preserves end-to-end TLS with Pusher.

### Stage the test artifacts

Use:

```bash
python3 security-v2/development/hyper-v/stage.py --help
```

Stage the accepted installer inventory, public signing certificate, and active pilot CA.

Pass the owner-only test Pusher configuration on WSL. The output bundle must contain only verified installers, public trust material, and setup scripts.

### Configure the Hyper-V host

Run the staged script in elevated Windows PowerShell:

```powershell
.\configure-host.ps1 -VmName '<Windows test VM>'
```

Use `-Inspect` to inventory Hyper-V.

The script attaches the VM to a dedicated internal switch and transfers the bundle to `C:\LifeAppLab` using Hyper-V Guest Services.

Use `Copy-VMFile` for subsequent verified artifacts.

Keep the VM on its isolated switch without:

- A default gateway.
- DNS access.
- NAT.
- Shared drives.
- Clipboard redirection.

### Configure the Windows guest

In the VM console, run as administrator:

```powershell
C:\LifeAppLab\setup-guest.ps1
```

The script maps the guest's `localhost:8790` and `localhost:8791` to the pinned WSL issuer and hub, verifies certificate and installer fingerprints, checks network isolation, and installs the pilots.

Trust entries belong to the guest user running the pilots.

Keep production resources, credentials, and financial records outside the VM.

### Checkpoint and acceptance

After the guest reports readiness, run the staged host configuration script with the same VM name and `-Checkpoint` from the elevated host shell before signing in.

Preserve the checkpoint:

`Life App Windows pilot - clean baseline`

When reusing the VM:

- Start the required WSL services.
- Recheck guest TLS and network isolation.
- Verify the intended pilot environment before signing in.
- Run native Pusher delivery, reconnection, and revocation against fictional documents.
- Keep a second authorized test subscriber active when verifying revocation.

Do not use production accounts, secrets, or financial data for Windows pilot acceptance.

## Security V2 development and testing

Security V2 includes production authentication infrastructure and isolated development, staging, interoperability, and security testing environments.

Use the synthetic HTTPS pilot and fixtures in `security-v2` for authentication, vault, financial, and synchronization development.

Start the pilot with:

```bash
npm --prefix security-v2 run pilot -- review
```

Use a new pilot name when a fresh account is required.

Use the fixture SMS commands documented in `docs/security-v2-review.md` to reproduce financial scenarios.

Keep test credentials and private data outside Git.

### Synthetic financial isolation

Run synthetic financial work on Linux or WSL with Bubblewrap and Linux user namespaces enabled.

Before using changed pilot code, run:

```bash
npm --prefix security-v2 run test:isolation
```

Preserve the following isolation requirements:

- Loopback-only networking.
- Separate mount and process namespaces.
- Owner-only runtime directories.
- Independent local application and authentication authority databases.
- Generated test credentials.
- A source copy without dotenv files.
- No access to the host checkout, home directory, provider sockets, or production credentials through sandbox mounts.

The launcher checks the actual PostgreSQL target and verifies the HTTPS pilot identity before submitting an SMS fixture.

Preserve these controls when changing tests, migration rehearsals, pilot builds, or environment configuration.

Normal Web development may explicitly use production resources. Synthetic testing must remain separate from that process.

Vite's `envDir` setting alone does not control Nitro's dotenv loader.

Do not assume that a development URL, branch name, database name, or environment variable guarantees isolation. Verify the actual runtime destination.

Never submit synthetic financial records to production.

See [the December 5 incident](docs/security-v2-incident-2026-12-05.md).

### Production security boundaries

Never ask the owner to enter any of the following in chat:

- Production passwords.
- Secret Keys.
- Session or refresh grants.
- Vault encryption keys.
- Recovery keys or codes.
- Private signing keys.
- Production service credentials.

Investigate production issues through approved, privacy-safe diagnostics such as HTTP status codes, sanitized error codes, event counts, and synthetic reproduction.

Treat the following as separately approved operations:

- Production authentication deployment or policy changes.
- Legacy credential retirement.
- Real financial data encryption and migration.
- Changes to production signing identities or trust roots.
- Destructive data operations.
- Credential or key changes with irreversible consequences.

The existence of an implemented feature or a successful local test does not authorize a production change.

Preserve the distinction between authentication, authorization, device ownership verification, session renewal, and vault encryption.

Do not weaken security checks to resolve development or compatibility problems.

### Branches and deployment

Keep automated Vercel deployments disabled for the Security V2 development branch.

Publish checkpoints to that branch only after:

- Verifying GitHub Actions and Vercel deployment triggers.
- Checking the target branch and environment.
- Scanning outgoing commits for credentials and real data.

Keep real Google identity acceptance separate from the synthetic financial pilot.

The Web OAuth audience is a public client ID. Downloaded OAuth JSON files must remain outside Git.

Verify the Android application package and effective signing certificate for each distribution channel.

Use the existing GitHub Actions signing and publishing configuration for the personal release.

Keep signing keys and credentials out of Git, chat, documentation, logs, and build outputs.

See:

- [Acceptance checkpoint](docs/security-v2-final-integration.md)
- [Personal release checklist](docs/life-v3.0.0-release-plan.md)

Update `security-v2/README.md` and the relevant platform READMEs when security behavior, authentication requirements, development procedures, or release status changes.

## General implementation practices

Before making changes, inspect the relevant implementation and existing platform-specific instructions.

- Preserve existing user data, settings, installation identities, and compatible behavior unless the task explicitly requires changing them.
- Prefer fixing the underlying cause rather than introducing temporary workarounds.
- Reuse existing shared protocols, validators, components, and synchronization mechanisms.
- Avoid creating parallel implementations of financial calculations or security policies.
- Keep unrelated refactoring outside the scope of the current task.
- Do not remove existing safeguards merely to simplify implementation.
- Do not hardcode credentials, machine-specific production configuration, or sensitive information.
- Use isolated fixtures for tests involving financial data or authentication.
- Run relevant tests for every affected platform.
- Do not claim that a build, test, deployment, or acceptance check succeeded unless it was actually completed.
- If an operation cannot be verified, report the limitation explicitly.

When modifying an established feature, check whether its documentation, tests, API consumers, and deployment requirements also need to change.

## Definition of done

A task is complete only when:

- The requested functionality is implemented.
- WPF includes and verifies the corresponding feature, fix, or behavior unless the user explicitly excluded WPF.
- Existing data and supported workflows are preserved.
- Cross-platform consequences have been considered.
- Relevant tests and any builds needed for verification have been completed.
- Any local deliverables explicitly requested by the user have been generated and verified.
- Every affected platform README has been updated.
- Related documentation is consistent with the current implementation.
- Obsolete instructions have been removed or clearly marked as historical.
- No credentials or private data have been exposed.
- Remaining limitations and unverified behavior are clearly reported.

The final handoff must summarize implementation changes, affected platforms, test results, documentation updates, and any remaining deployment or acceptance requirements. Include links to local artifacts when the user requested them.
