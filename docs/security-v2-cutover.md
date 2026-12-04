# Security V2 acceptance and production cutover

## Acceptance evidence

| Check | Outcome |
| --- | --- |
| Physical Google and OPAQUE sign-in | The owner reported success on the Samsung. The staging database showed four distinct enrolled subjects and zero Android sessions when checked. The intended production allowlist is three independently verified identities. The fourth staging entry, `adiya random`, was intentionally enrolled for the revocation test. Keep the production allowlist separate. |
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

Use [Google Auth Platform Clients](https://console.cloud.google.com/auth/clients?project=my-personal-app-5eb8d) after approval of the production enrollment preparation.

| Client | Input |
| --- | --- |
| Life App Security Production Web | Create a distinct **Web application** client in `my-personal-app-5eb8d`. Record the public client ID as the production Android ID-token audience. The planned native Credential Manager flow uses empty browser origins and redirect URI lists. |
| Life App Security Production Android | Use the existing **Android** client if Google already has this package and certificate in the same project. Otherwise create a client for package `life.android` and SHA-1 `70:51:E8:76:B1:6B:BA:DE:8F:B0:01:94:2E:A9:80:E6:1F:35:97:32`. |

The APK installed on the Samsung and the local Direct release APK both reported that fingerprint. The verified release workflow also compared the actual Play and Direct signing certificates successfully. Confirm it again against the exact signed build that will ship. The staging package, certificate, and OAuth audience stay in the staging realm. [Google client configuration](https://support.google.com/cloud/answer/15549257) · [Credential Manager](https://developer.android.com/identity/sign-in/credential-manager-siwg-implementation)

## Approval sequence and rollback

1. Finish independent review and shipping-client pilot acceptance. Use the provisioning command in the review handoff to initialize a fresh authorization database in one transaction with a new deployment UUID. Grant the app verification role schema usage and execution of `life_auth.check_app_session(uuid,bytea,boolean)`, `life_auth.revoke_app_web_session(uuid,bytea,bytea)`, and `life_auth.check_sms_machine(uuid,bytea)`. The issuer manages the tables under its own privileges. Use the UUID for `LIFE_AUTH_V2_AUTHORITY`, the restricted verifier URI for `LIFE_AUTH_V2_DATABASE_URL`, and a verified CA in `LIFE_AUTH_V2_CA_PEM` if the authority uses a private root. The role and URL must be separate from the app's `DATABASE_URL`.
2. Create and verify the Google production OAuth clients and host the issuer only on approved HTTPS origins. Use new OPAQUE setup and state keys, account salt, locally chosen password and locally generated Secret Key. Deliver the one-time bootstrap through the operator's private portal. Pair the three production accounts one at a time and verify signature, audience, issuer, expiration, nonce and subject in the production realm. Use the portal's expected email during the pairing action and keep the stable subject thereafter. Verify the roster contains exactly your three intended identities. Generate any later vault key separately on a client.
3. Smoke-test the isolated synthetic environment with main-app builds while preserving the old clients' access. For Android verify owner screen, same-port reconnect without retry polling, local storage gate, and controlled uninstall confirmation. For browser, Android, WPF and Tauri verify expired tokens, refresh rotation, revocation, logout and old clients in parallel. Verify SMS-only ingestion, Quick Commands and queued actions, notifications and persistent work, Life Inbox, desktop command acknowledgments, reports, Pusher reconnect/invalidation, and Play/Direct/Windows automatic updates. App authentication and service credentials have separate scopes.
4. Request approval for any production deployment, then enable `LIFE_AUTH_V2_PILOT=1` only during an agreed pilot. Keep both legacy secrets in service while the real clients enroll. Test token routing at every protected boundary and replay the rollback transition with synthetic state. Roll back this pilot by disabling the flag, returning compatible clients to legacy auth, and revoking issued pilot grants at the issuer before re-enabling. Preserve the storage coordinator head throughout an auth-only rollback. A data restore is a separate operation.
5. Before retirement, obtain separate approval to freeze writes temporarily and capture fresh verified recovery points. Confirm every enrolled client can use new auth and all relays have scoped credentials. Enable the reviewed `LIFE_AUTH_V2_POLICY=required` policy before retiring legacy values. Enable `LIFE_SMS_AUTH_POLICY=required` only after every configured relay has an active, scoped grant. Removing `APP_PASSWORD` alone in the current app can reopen legacy access. Test every protected path with missing, old, malformed, expired, and wrong-realm credentials. Monitor stale clients, sync effects and release checks during a stated rollback window. Require explicit approval before disabling `MOBILE_SECRET` or `APP_PASSWORD`. Installing or upgrading a production client uses the existing signed release workflow.
6. After the approved auth cutover and independent encryption review, begin a separate ciphertext migration. Alias the rollback target to a verified version of the encrypted data once newer encrypted writes exist. Restoring an older plaintext head over newer writes can lose data. Restore destinations require the approved provider-specific procedure and a separate operator action.

## Financial balance phase

The bank-observed balance originates in `spend/data.json` bank receipts. `dailyBalances` is a derived projection. The fictional rehearsal encrypts a shadow observation ledger, verifies the ciphertext against authenticated version metadata, reproduces the same delayed-SMS ordering and daily projection after decrypting, and leaves a recoverable legacy head. A shadow test alone cannot change the privacy of the current live app.

Move balance-bearing SMS parsing and exact minor-unit conversion to an authorized client. Maintain stable receipt IDs and timestamps, including late deliveries. Produce comparisons, calendar and runway calculations on unlocked clients. Review which amounts can remain public because transaction amounts plus a known balance allow reconstruction. Keep balance data out of raw SMS forwarding, action logs, mobile projection fields, browser and desktop cache, cron output, report payloads, D1/Blob/Postgres plaintext replicas, and third-party email or AI calls. Keep the Pusher document signal small and its delivery retryable, and retain compact expense alerts only after auditing their amount and projection fields. Store before publishing, deduplicate stable operation IDs and refresh on startup, resume and reconnect.

## Independent review required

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
