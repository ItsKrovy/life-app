# Security V2 readiness checkpoint

## Production decision

**NO-GO for Stage A.** The production repair and development isolation checkpoint passed. Production authentication still requires incident follow-up on the relay credential, independently enforced release approval, real OAuth on both Android distribution paths, signed-client lifecycle acceptance, private realtime revocation acceptance and independent review. Stage B legacy retirement and Stage C balance encryption each require separate owner approval. [Enrollment and platform guide](security-v2-review.md) · [Cutover, rollback and restore runbook](security-v2-cutover.md)

## Incident and backups

Read-only checks reconciled 19 production coordinator heads against D1, Supabase and Vercel Blob. The three repair receipts are present, the genuine bank receipts retained their contents, and the identified fixture IDs and markers are absent from active records. The coordinator had zero pending jobs. Five encrypted archive checksum manifests passed. Earlier disposable database restores verified the archive inventories. The production migration still needs fresh provider recovery points and a fresh restore against the approved write freeze. [Incident evidence](security-v2-incident-2026-12-05.md)

The HTTPS pilot now isolates the filesystem and process table as well as the network. Bubblewrap mounts the selected pilot state and a dotenv-free source copy. The host home and checkout, credentials and provider sockets remain outside the mount view. The former runtime remains incident evidence. Use a new pilot name for a fresh fictional account and keep fixture SMS on the loopback pilot. [Development commands](security-v2-review.md#isolated-developer-environment)

## Acceptance evidence

| Surface | Verified in this pass |
| --- | --- |
| Shipping Web | 537 tests, type check, production build and Chromium HTTPS pilot passed. Browser checks covered sign-in, secure cookies, protected navigation, foreign-origin rejection and logout. Local Korean spelling loaded WASM and found the expected typos after the browser was offline in legacy compatibility mode. |
| Security V2 and isolation | Five isolation tests passed, including host dotenv and filesystem denial. The isolated browser and SMS clients used their own sandbox with access only to the two pilot TLS sockets. Duplicate, late and income fixture delivery passed. Eight vault and account tests, the HTTPS issuer suite, staging Google claims suite and four interoperability tests passed. The tests include OPAQUE key checks, revocation, refresh rotation and reuse, key wrapping, recovery and a disposable backup restore. |
| Web realtime | The endpoint tests exercise same-origin Web authorization, missing and revoked native authorization, channel and socket validation, payload size, and the signed response. The shipping V2 HTTP probe and external private Pusher lifecycle are separate acceptance boundaries. |
| Android Direct and Play | Signed both APK flavors and the Play bundle with the existing isolated signer. Both flavors passed the full V2 unit suites after updating the test transport to exercise the pinned-origin bearer check. Finance report and SMS transport, Quick Commands and Life Inbox fixtures pass in V2. The emulator updated the pilot Direct APK from version code 5 to the Play-flavor APK at 6 in place. It returned to the owner gate with account selection, retry and exit. Android's uninstall confirmation appeared, and canceling left the pilot installed. |
| Windows | Windows .NET 10 Release and WPF fixtures passed. Packaged WPF x64 pilot 0.1.25 and built the Tauri Windows Release executable. Both use the existing isolated Authenticode signer and have verified SHA-256 sidecars. The Tauri portable fixture suite passed 18 tests. A trusted Windows test profile still needs interactive native enrollment, reconnect, recovery and normal signed update acceptance. |

The production Samsung APK was read for its public certificate fingerprint. Its app, settings, credentials and local data were left intact. The synthetic Android update used the side-by-side emulator package. Current signed packages use isolated signer trust and fictional enrollment.

## Realtime

| Path | Published data |
| --- | --- |
| Deployed public `spend` | `expense-added` can include expense rows, settings, spending and savings projections and savings balance. `refresh-balance` carries the sender setting. `document-changed` carries a pathname and operation ID. |
| Standalone Web hotfix | `document-changed` carries a registered pathname and operation ID. `refresh-balance` carries an empty object. The phone uses its configured sender. |
| Security V2 private channel | `private-life-documents` carries the same minimal signals. The app issues a subscription signature after verifying the current Web session or native device credential and validating the socket ID and channel. |
| App release channels | Public Android, WPF and Tauri update announcements contain release identifiers. Manifests and downloads use their existing distribution checks. |

The standalone fix is commit `5c070dc` on `codex/finance-realtime-privacy`, based on the reverted production branch. It passed all 533 Web tests in isolation. Deploy it after owner approval as a separate Web release. Verify an authenticated client refreshes after an approved ordinary edit. Use a separate Pusher test app to verify the event shapes. If a later hotfix regression requires rollback, keep the restricted publisher when rolling back the affected change. Returning to the old publisher would restore disclosure.

The deployed source and enabled production realtime configuration establish potential historical exposure. Per-subscriber evidence is unavailable. Review retained Pusher metrics and access records for the relevant window without collecting raw finance payloads. Track copies known to be retained by the provider or subscribers. The Pusher application key identifies the app. Rotation of the publishing secret cannot undo earlier disclosures. [Pusher channel authorization](https://pusher.com/docs/channels/server_api/authorizing-users/)

Set `LIFE_PUSHER_PRIVATE=1` after all shipping clients support private subscription. A revoked bearer grant cannot authorize a new subscription or fetch a protected snapshot. An already-subscribed socket can observe invalidation timing until it disconnects. Complete provider-side disconnection driven by durable revocation and verify it before Stage A. Verify reconnect and missed-event recovery against a dedicated Pusher test app. The loopback pilot disables Pusher and endpoint tests use a local signer. To roll back the switch, remove that flag after approval and retain the restricted publisher.

## Web dependencies

The legacy Korean spelling stack resolved `nanoid@2.1.11` under both `hunspell-asm@4.0.2` and `emscripten-wasm-loader`. Advisories were CVE-2024-55565 (moderate) and CVE-2026-67213, CVE-2026-67214 and CVE-2026-73086 (high). The package ran in the spelling worker. Both callers supplied the fixed length 45 to name virtual files. User text did not control the length, and these IDs had no credential use. The replacement `hunspell-wasm@0.3.0` removes both old NanoID entries and uses the existing dictionary. [NanoID advisories](https://github.com/ai/nanoid/security) · [Replacement source](https://github.com/rotemdan/hunspell-wasm)

High-severity GHSA-mrhx-c7xc-m3w5 also affected Zod in the Vercel Blob OIDC CLI configuration dependency chain. The override pins that Zod dependency to `4.6.6`. The new Web audit has zero high or critical findings. Eight moderate findings remain in the Drizzle Kit/esbuild and shadcn/minimatch tooling chains. [Zod advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)

## Release approval and Git checkpoint

GitHub reported `master` as unprotected and returned HTTP 403 with an upgrade requirement for the private repository's branch-protection and ruleset APIs. The existing Preview and Production GitHub environments lack reviewer rules. The branch contains CODEOWNERS, exact-SHA release classification and distinct release environment names. The classification now includes private realtime and Vercel configuration. These local checks do not control who can edit or dispatch a workflow. Keep ordinary Google Play, R2, tags and WIF publishing intact. [Branch protection availability](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches) · [Environment reviewer limits](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)

Before Stage A, enforce review and required tests at the exact release SHA through a boundary outside the editable workflow. Where the hosting plan supports it, require protected refs, current reviews, status checks and reviewer-gated release credentials with bypass disabled. Otherwise, use an independently administered signer and publisher that checks the diff from the last approved release and can automate ordinary changes. Confirm that a modified workflow, an unreviewed SHA and a different ref cannot get production grants before enabling Security V2.

Publishing push triggers are scoped to `master`. Vercel reports `web` as its project root and `master` as production. Earlier branch pushes created previews. The Vercel config now disables automated deployments on the Security V2 and hotfix refs. [Vercel Git branch controls](https://vercel.com/docs/project-configuration/git-configuration)

The Git history scan found two configuration placeholders and a historical Firebase client API key in `kotlin-life/app/google-services.json`. That file is absent from current tracked files. Verify the project's Android and API restrictions and rotate the client key through a separately approved signed update if those checks fail. Git ignores signing containers, private key files, client-secret JSON and targeted backup formats.

## Remaining plaintext and independent review

The synthetic shadow ledger authenticates inventory, order, epoch, revision and predecessor. The rotation rehearsal verifies the source batch, reseals exact minor-unit observations under a fresh key and links the replacement to its predecessor manifest. Hashes of source receipt IDs still permit correlation and require review before using this format for production balance records. Real balances are still inferable from bank receipts, dates and amounts, opening and closing observations, balance and runway projections, action logs, reports, replicas, exports and caches. An authorized client needs to parse balance-bearing SMS and calculate protected reports after unlock. Unattended services without usable vault keys must stay within the approved plaintext intake and report scope. Preserve the verified plaintext recovery point and newer ciphertext heads during Stage C. Reconcile authenticated ciphertext before switching readers on rollback. [Balance dependency map](security-v2.md#balance-dependency-map) · [Stage C procedure](security-v2-cutover.md#financial-balance-phase)

Provide the reviewer with `security-v2/authority`, `security-v2/production`, the pinned Rust and WASM implementations, JNI/.NET bindings, Web and native authorization, and the release policy. Review bootstrap and nonce consumption, Google audience and stable subjects, refresh reuse, session theft, credential storage, browser delivery and XSS/CSRF, cache teardown, provider isolation, update integrity, key wrapping and nonce reuse, recovery and backup restores. The internal verification records do not establish an independent audit. [Threat model and protocol](security-v2.md#threat-model)

## Owner actions

- In Google Auth Platform in `my-personal-app-5eb8d`, create the dedicated Web OAuth audience and register `life.android` for each distinct final Direct and Play signing SHA-1. The currently installed Samsung package matches the [recorded fingerprints](security-v2-review.md#evidence-and-remaining-acceptance). Compare to the final Direct candidate and Play App Signing page. [Google Play signing instructions](https://support.google.com/googleplay/android-developer/answer/9842756)
- After the approved authority deployment, choose the password in the trusted portal and save the locally generated Secret Key and separate recovery code privately. Pair the three production Google identities one at a time and confirm exactly three verified subjects. Verify recovery and enroll the signed clients. [Production setup instructions](security-v2-review.md#production-setup-and-approval-boundaries)
- Coordinate and approve relay credential rotation with the production relay operator. Approve the Web privacy hotfix separately. Arrange independent review and choose the release approval boundary. Review Stages B and C after the preceding stages pass their acceptance and recovery checks.
