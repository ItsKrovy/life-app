# Security V2 acceptance and production cutover

For the separate financial vault rollout, see the [owner-initiated transfer and recovery instructions](security-v2-shadow.md#owner-initiated-transfer). The authentication rollback described below predates vault creation. Once a vault exists, retain issuer support for vault credential rewrapping. Once a private head exists, an older Web deployment can expose stale ordinary records and split writes between stores.

## Historical acceptance evidence

The table records the cutover candidate. See the [Web README](../web/README.md) for the current feature inventory.

| Check | Outcome |
| --- | --- |
| Physical Google and OPAQUE sign-in | The owner reported success on the Samsung. An earlier staging check showed four distinct enrolled subjects. Subsequent staging acceptance verified revocation of the fourth. The intended production allowlist is three independently verified identities. The fourth staging entry, `adiya random`, was intentionally enrolled for the revocation test. Keep the production allowlist separate. |
| Unauthorized identity and incorrect secrets | HTTP staging tests rejected a signed Google token for an unlisted subject, rejected the wrong pairing email, and rejected incorrect password and Secret Key separately. Those checks used fictional subjects and test signing keys. |
| Persistence, expiry and revocation | The physical Samsung restored the same staging device after a cold app start and rotated its refresh grant. The HTTP test completed an in-progress OPAQUE exchange after a database reconnect, admitted a single winner for concurrent proof and refresh submissions, revoked a device, and denied its refresh. Removing an owner or expiring its approval also denied Android sessions. |
| Offline and uninstall | The physical Samsung stayed locked without its staging USB route and retained the refresh grant. Android displayed the system uninstall confirmation. Cancel left both apps installed. After reconnect the same staging device resumed without re-entering credentials. The emulator independently passed the offline lock and uninstall confirmation checks. |
| Recovery | The prior staging lockout was recovered from a verified private backup and fresh bootstrap while retaining the enrolled Google subject. The fictional vault restore also demonstrated decrypting from recovered ciphertext with the original secrets. Vault recovery and resetting an authentication-only staging credential have different consequences. |
| Legacy and V2 policy | The branch-only verifier keeps legacy access while the pilot is off, verifies V2 grants against a separately identified database in the pilot, and fails closed for an invalid explicit V2 grant. Web server functions, the web auth gate, file downloads, the mobile snapshot and command API, Korean operations, and finance report entry points use the shared authorization decision. SMS ingestion, scheduler credentials, coordinator effects and public/signed release behavior retain their existing entry points. |

The [review handoff](security-v2-review.md) records the branch implementation, current pilot evidence, and requirements for each approval. The existing physical staging acceptance remains applicable to the staging package. Shipping pilot builds have separate signing and acceptance evidence.

## Verified read-only backups

- The Supabase public schema and rows were exported over hostname-verified TLS to an encrypted PostgreSQL archive. The full archive restored into a disposable RAM-backed local Postgres instance. Document and replica inventories passed. Rehearsal used local placeholder provider roles and a clean destination schema. The archive excludes credentials and provider-managed schemas outside `public`.
- The Cloudflare D1 document replica database was exported and encrypted. The archive decrypted byte-for-byte, restored to in-memory SQLite, and passed SQLite integrity checks. All 19 current coordinator heads matched D1 backup entries on pathname, generation, revision and digest at the time of verification. The Durable Object's operation receipts and pending jobs are separate from the replica payloads. Obtain provider recovery bookmarks and record drained jobs before cutover. [Cloudflare Durable Object recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) · [D1 backup and export](https://developers.cloudflare.com/d1/reference/time-travel/)
- Local archives live outside the repository under `~/.local/share/life-app/recovery/archives`. Each completed directory contains `SHA256SUMS` and an owner-only `manifest.json` mapping it to the separate recovery key under `~/.local/share/life-app/recovery/keys`. Before cutover, repeat captures after the approved write freeze, capture provider metadata and provision a separate recovery copy under the owner's control. That separate copy covers a lost computer. [Supabase TLS verification](https://supabase.com/docs/guides/platform/ssl-enforcement)

## Production OAuth preparation

The dedicated Web OAuth audience, owner-confirmed Android OAuth binding and shared effective Direct and current Play signing certificate are recorded in the [integration checkpoint](security-v2-final-integration.md#android-oauth-and-on-device-acceptance). Use its locally prepared build and issuer inputs. Verify Play’s active signing groups on the exact restricted candidate. Complete the three real account selections and one unlisted-account check on the private signed Direct candidate against the isolated acceptance authority. Confirm the Play-delivered signer and update after the approved release. [Enrollment and acceptance](security-v2-final-integration.md)

## Approval sequence and rollback

### Before Stage A

1. Record the full source SHA, carry forward Windows and signed update evidence, and record the shipping-signed Android OAuth and private sync checks. Use the existing GitHub Free repository and credentials. [Personal release checklist](life-v3.0.0-release-plan.md)
2. In the private change record capture the commit, owner cutover approval, UTC change and recovery windows, exact issuer and Web origins, authority UUID, Vercel project and current deployment IDs for all live domains, rollback deployment, Worker version, D1 and Durable Object recovery identifiers, and the prior signed updater manifests and Play track/version. Add the proposed build digest, provider identity, rollback target and verification operator for each of Android Direct, Play, WPF, Tauri and Web. Confirm the live SMS credential and coordinator head inventory by read-only checks. The rollback Web deployment must include the restricted public Pusher publisher and the current relay configuration. Capture fresh app and provider recovery points and observe a disposable restore before approving Stage A. Back up the authority after enrollment.
3. Stage the five `3.0.0` artifacts from the reviewed tree with their channel-specific identities. Read the live Android version-code ceiling again before signing. Prepare a signed roll-forward recovery build plan for installed native clients because distribution version checks prevent a downgrade. Keep the umbrella tag and public manifests on their preceding release while checking staged metadata. [Stable publication](life-v3.0.0-release-plan.md#stable-publication)

| Candidate | Production build inputs to verify |
| --- | --- |
| Android Direct and Play | `life.android` with `-PversionName=3.0.0`, the same newly reserved `-PversionCode`, exact `securityV2Issuer` and `securityV2Hub` origins, and `securityV2GoogleClientId` matching the issuer audience. Use the approved Direct and Play upload signers and verify delivered Play signers. |
| WPF | `desktop-v2/installer/package.ps1 -Version 3.0.0` with `-SecurityV2Issuer`, `-SecurityV2Hub`, `-SecurityV2NativeLibrary` and the production release public key. Verify package `LifeWpf`, channel `stable`, and the separately signed manifest against the installed trust root. |
| Tauri | Set `LIFE_TAURI_SECURITY_ISSUER` and `LIFE_TAURI_SECURITY_HUB` to the approved origins in the unprivileged build. Verify `life.desktop`, NSIS version `3.0.0`, the production updater public key and the approved installer and updater signatures. |
| Web | Verify the checkout's `web` package version, production build output, intended production project, issuer trust and deployment identity. Stage the Web environment and build as approved in Stage A. |

Acceptance package IDs, loopback origins, test signers and update-test flags are excluded from the stable build inventory.

On December 6 the Vercel production domain inventory contained `glpzghoo.space` and `glpzghoo.vercel.app` in `prj_JkgNl1XcB4Gpx7wjiGJ0nQML9uuR`. Both pointed to `dpl_8tC39Jp2RLqyFXtMnyKCpHuFj8nF`. Refresh this baseline immediately before the approved cutover and bind the observed predecessor to the approval.

### Stage A | Production authentication and compatible v3.0.0

1. With Stage A approval, initialize the fresh authority with the reviewed provisioning command and five restricted grants. Start the issuer on the approved HTTPS origin. Verify the profile, TLS, database identity and role isolation. In the trusted portal the owner completes bootstrap, saves separate recovery material and pairs the three Google accounts. Confirm the roster count and audit outcomes. [Provisioning and enrollment](security-v2-review.md#production-setup-and-approval-boundaries)
2. Stage the production-targeted Web deployment with `LIFE_AUTH_V2_PILOT=1`, the authority UUID, restricted verifier URL, exact issuer and canonical Web origins, and the private database CA only if needed. Keep `APP_PASSWORD`, `MOBILE_SECRET` and the rotated `SMS_SECRET` active. Leave `LIFE_AUTH_V2_POLICY` and `LIFE_SMS_AUTH_POLICY` unset. Set `LIFE_AUTH_V2_LEGACY_UNTIL` to the approved future UTC timestamp. A missing, invalid or elapsed timestamp immediately requires V2. Schedule a decision before that timestamp. If Stage B still lacks approval, execute the approved Stage A rollback or obtain a separately authorized compatibility extension before the deadline.
3. Stage without domain assignment and inspect the exact deployment ID, metadata and aliases. Verify the staged build through its approved access path. Promote the staged production deployment in the existing Vercel project. Confirm both production domains serve that ID, the expected canonical portal origin accepts authentication, and V2 and legacy requests succeed on their intended boundaries. Check incorrect, revoked and wrong-realm requests fail. Verify `HEAD /api` for the existing relay, background jobs, effects backlog, document reads and genuine invalidations. Use the separate pilot for fixtures. [Staged Vercel promotion](https://vercel.com/docs/deployments/promoting-a-deployment)
4. Keep `LIFE_PUSHER_PRIVATE` unset while clients enroll and legacy clients still depend on public invalidations. Enable it in a separately reviewed production deployment only after signed-client Pusher acceptance and after the rollout plan accounts for legacy subscribers. Check revocation, surviving-session delivery and reconnect with the approved production canary. Revert to the restricted public payloads if delivery regresses.
5. Once the production canary passes, publish the approved Android Direct and Play, WPF and Tauri stable artifacts and verify their live channel versions, effective signers, manifests and normal updates. Verify Web displays `3.0.0`, publish the umbrella `v3.0.0` release after all five channels pass, and record the final provider IDs and receipts. Record enrollment and compatible legacy access through the agreed observation window.
6. Abort on wrong issuer or alias, a bypass, rejected valid client, accepted revoked grant, lost sync, relay failure or increasing pending effects. Stop rollout and new grants. Roll back to the preverified compatible Web deployment and verify all live aliases. On Vercel Hobby, verify the previous deployment is the intended instant rollback target before promotion. Revoke Stage A grants and verify current relay/authenticated reads. For installed native clients use the separately approved signed roll-forward recovery if needed. Preserve storage heads, replicas and the rotated SMS credential. [Vercel Instant Rollback](https://vercel.com/docs/instant-rollback)

### Stage B | Legacy credential retirement

Obtain Stage B approval after enrolled clients and relays are verified. Capture a fresh preceding recovery point and scoped relay inventory. Deploy `LIFE_AUTH_V2_POLICY=required` with legacy secrets still retained for controlled recovery. Deploy `LIFE_SMS_AUTH_POLICY=required` only once each configured relay has a working scoped grant. Verify missing, old, malformed, expired and wrong-realm requests are denied while active clients, relays, cron and reports continue. Observe the agreed rollback window before deleting the approved legacy credential values. If the change fails, reassign the preceding compatibility deployment and verify reads, the relay and effect drain. Treat deletion or replacement of any additional machine or scheduler secret as its own explicitly scoped operation.

### Stage C | Real balance encryption

Obtain Stage C approval after independent encryption review, a successful authorized-client recovery rehearsal and verification of the production migration tooling. Freeze balance writes, drain queued relays and effects, and capture fresh off-machine encrypted backups plus the exact coordinator and provider recovery inventory. Observe a disposable restore before changing the authoritative data. Reconcile receipts, minor-unit totals, late-arrival order, all derived projections and data destinations against the encrypted shadow state. Switch readers and writers only after parity and after verifying the authenticated head on each client. Resume one authorized writer, verify a new encrypted write and downstream views, then resume remaining writers. Roll back by serving the most recent verified compatible ciphertext head and preserving newer writes. Legacy plaintext cleanup needs a separate verified retention decision.

## Financial balance phase

The bank-observed balance originates in `spend/data.json` bank receipts. `dailyBalances` is a derived projection. The fictional rehearsal encrypts a shadow observation ledger, verifies the ciphertext against authenticated version metadata, reproduces the same delayed-SMS ordering and daily projection after decrypting, and leaves a recoverable legacy head. A shadow test alone cannot change the privacy of the current live app.

Move balance-bearing SMS parsing and exact minor-unit conversion to an authorized client. Maintain stable receipt IDs and timestamps, including late deliveries. Produce comparisons, calendar and runway calculations on unlocked clients. Review which amounts can remain public because transaction amounts plus a known balance allow reconstruction. Keep balance data out of raw SMS forwarding, action logs, mobile projection fields, browser and desktop cache, cron output, report payloads, D1/Blob/Postgres plaintext replicas, and third-party email or AI calls. Keep the Pusher document signal small and its delivery retryable, and retain compact expense alerts only after auditing their amount and projection fields. Store before publishing, deduplicate stable operation IDs and refresh on startup, resume and reconnect.

## Future independent audit

Review the vetted OPAQUE implementation and native bindings, issuer and browser integrity, scoped refresh and bootstrap races, offline Keystore and DPAPI storage, device enrollment permissions, statement privileges, absolute session lifetimes, key and nonce management, storage consistency, inference from plaintext finance events, and the complete production release and rollback process.

## Restore verification and access recovery

Use an owner-only scratch directory in RAM for restored plaintext and a disposable
database with a loopback-only listener. Check that the target host and database
name refer to the rehearsal before restoring. Read `archive`, `keyDirectory`, and
`keyFile` from the private manifest without printing the key. Keep a separate
off-machine encrypted copy and a separately controlled copy of the backup key.

```bash
(cd "$archive_directory" && sha256sum -c SHA256SUMS)
umask 077
restore=$(mktemp -d /dev/shm/life-restore.XXXXXX)
gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$backup_key_file" \
  --output "$restore/archive" --decrypt "$archive_file"
```

For Supabase, use the PostgreSQL major version used in the restore rehearsal.
Inspect the archive inventory with `pg_restore --list "$restore/archive"`. In the
disposable database, restore with `pg_restore --exit-on-error --no-owner
--no-privileges --dbname "$disposable_database_url" "$restore/archive"`. Create
any provider placeholder roles in that database if the archive references them.
Compare document and replica inventories without logging payloads. For D1, load
the export with SQLite into a fresh temporary database and run
`PRAGMA integrity_check`. Export the tuple of pathname, generation, revision and
digest for each restored head. Compare against the coordinator inventory captured
at the write freeze. Verify pending Durable Object effects and operation receipts
separately in provider recovery. Retain the original encrypted archives through
the verified cutover and rollback window.

For the authority, back up the registration database and the OPAQUE setup
separately from the live database roles. Treat the challenge encryption key as a
secret. When restoring authentication, prevent old session, challenge and
machine grants from becoming usable again. Recover the owner roster from a
verified snapshot, rotate machine credentials independently, and enroll devices
afresh. These steps recover access. Vault recovery needs a compatible wrapped
vault key and the independent decryption material. Rehearse both from a spare
authorized client before relying on either.

## Native device continuity

Validate the issuer and all four clients on a new synthetic HTTPS pilot. Cover a legacy refresh grant after Android's Google lease elapses, an already expired legacy refresh grant, offline resumption after the full seven-day session window, process and OS restart, in-place update, and portal revocation while a second Pusher subscriber remains connected. Use the dedicated Windows 11 VM for WPF acceptance and a separate test Pusher app for generated events.

After the separate production authentication approval, verify the authority recovery point and database identity. Apply `security-v2/production/trusted-device.sql` as the schema owner before rolling out the issuer code. Keep the new issuer endpoints available before releasing the Android and WPF builds. The clients can migrate current refresh grants without changing device IDs. An already expired pre-migration refresh grant requires fresh enrollment. Apply the updated migration even if the Android and WPF column already exists. It replaces the old two-platform check while preserving the unique key and all device rows. Verify the resulting constraint before enabling the new issuer. Deploy the matching `portal.bundle.js` with the issuer and allow the Web proxy to forward only the signed resume and forget actions from the configured origin. The new clients support an older issuer during rollout. Tauri migrates a live refresh grant in place. Web retains the existing session until the next explicit OPAQUE sign-in. A trusted browser receives an access cookie without a refresh cookie. Wait for the issuer probe and the Web status flag `browserDevice: true` before treating the new behavior as live.

Verify the public issuer separately from the client build. A healthy `GET /api/android/status` can coexist with an old issuer or missing schema. Run the following from the repository root with the exact HTTPS origin used by the release.

```bash
node security-v2/production/check-device-trust.mjs "$LIFE_SECURITY_ISSUER"
```

The check submits a new, unregistered P-256 public key to each platform's `device/resume/start`. Only `404 device_not_trusted` confirms that the issuer performed the key lookup. `404 not_found` means the deployed route is missing. On `503`, check the issuer's connection to the intended authority and the `trusted_key` migration. The command never supplies credentials or enrolls a device. For Web the direct check uses the issuer origin. Also test the canonical hub’s same-origin proxy. The Android and WPF release workflows run the check for their platform and emit a warning if it fails. The workflows do not deploy the issuer.

Confirm the transition separately using aggregate counts of devices with a registered key and a successful signed renewal. An Android device that still has a valid refresh grant can migrate even after its old Google approval expires. Preserve the installation and app data. If the old Google prompt is still visible, **Дахин шалгах** retries recovery. Do not manually mark a device trusted or extend its bearer grants.

For reversal, preserve signed device recovery using an issuer build that supports `device/resume` and `device/forget`. A device that completed migration has retired its bearer refresh family. An older issuer or client cannot recover that device with the retired grant. Use a forward repair or explicitly approved device re-enrollment when the signed endpoint cannot be restored.
