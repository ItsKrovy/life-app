# Security V2 encryption roadmap

Security V2 authentication shipped in Life v3.0.0. The vault work below has a separate rollout. No production vault creation, financial migration, legacy credential retirement or deployment is authorized by this plan.

## Current implementation boundary

The [encrypted-only application profile and acceptance guide](docs/security-v2-shadow.md#encrypted-only-application-profile) describes the application and isolated tests. The WPF, Android and Tauri release workflows select the encrypted profile. WPF, Web, Android and Tauri can create and verify an encrypted copy of the 18 registered documents. WPF and Web can also start an empty encrypted ledger without importing an ordinary document. After the first independent edit, all four clients verify the private history and stop importing source revisions. Encrypted Android releases use the protected SMS outbox. Publishing a client does not migrate records, remove readable backups or retire credentials.

## Phase 1 · Vault access and recovery

Implemented for the isolated HTTPS pilot and the separately selected encrypted application profile. See the [test guide](docs/security-v2-review.md#phase-1-vault-pilot) and [Security V2 README](security-v2/README.md).

- The Life Issuer portal creates one random vault key. AES-256-GCM protects two copies, one under the locally derived unlock key and one under a separately saved recovery key.
- WPF, Web, Android and Tauri support explicit unlock and lock. The encrypted clients can reopen after a credential unlock using a locally protected key tied to the current device and issuer envelope. All four clients support revocable device renewal with a compatible issuer. Existing bearer sessions retain their seven-day limit until enrollment. See [protected storage and session checks](docs/security-v2-shadow.md#encrypted-only-application-profile). Recovery stays temporary. Manual lock and sign-out discard remembered access.
- Password or Secret Key changes preserve the vault key. Account recovery requires the account recovery code and the independent vault recovery key once a vault exists. Credential replacement revokes sessions and trusted devices. Losing both ways to open the vault can permanently prevent recovery.
- Financial documents, offline queues, caches, reports and notifications retain their current formats. Phase 1 does not encrypt existing records.

### Before enabling any production vault

- [ ] Verify the native UI on isolated Windows 11 and Android devices. Cover enrollment, backgrounding, sleep, automatic lock, revoked devices, network interruption and updates. Keep real Google acceptance separate.
- [x] Restore a synthetic issuer's durable owner and deployment rows into a clean database without device grants, verify both recovery factors and open an encrypted test record.
- [ ] Repeat from the chosen provider backup on clean native devices, including independent verification of the latest trusted revision.
- [ ] Review recovery-key loss, compromise, rotation, backup retention, client integrity and rollback to older issuers. Credential replacement alone cannot revoke a copied key or old ciphertext.
- [x] Test interrupted and concurrent credential changes, including recovery after a lost success response in the isolated issuer fixture.
- [ ] Review the protocol independently and obtain separate production approval.

## Phase 2 · Encrypt financial documents and local copies

The shared contract, encrypted snapshots and pending copies, idempotent writes, conflict retention and isolated PostgreSQL export and restore are implemented for synthetic data. Primary stores, historical provider copies and application editing still require migration and acceptance. Build Phase 3 replacements for server computations before switching their inputs to ciphertext.

1. Inventory all copies of bank balance observations, expenses, transactions, salary and income, savings, deposits, loans, bills, logs, summaries and achievements. Include historical generations, replicas, report payloads, SMS queues and browser storage. A balance can be reconstructed from other records.
2. Define versioned authenticated envelopes and a key rotation policy. Bind records to account, purpose, record identity, key epoch and revision. Authenticate ordering, deletions and batch completeness. Document which routing metadata remains visible.
3. Port reads and writes across WPF, Web, Android and Tauri. Encrypt pending writes, merge bases and offline snapshots. Preserve operation IDs, conflict handling and unsynced edits. Prevent older clients from overwriting encrypted data.
4. Rehearse a shadow migration. Compare decrypted results and exact financial totals, exercise late SMS and offline edits, corrupt a test copy to verify rejection, then restore from backup on a clean device. Verify database exports and replicas contain no readable protected values.
5. Stop before any real migration. Require an approved write freeze, fresh verified recovery point, compatible rollback path and explicit retention and deletion decisions.

## Phase 3 · Remove server dependencies on plaintext

The encrypted application profile includes mandatory protected Android intake for enabled senders, local dashboard views on WPF and Android, WPF balance review and expense entry, Web dashboard and module editing with explicit encrypted saves, Web confirmation of local commands and encrypted summaries, a focused Tauri schedule and expense view, and durable private invalidations. Web and WPF check the previously saved SMS prefix. Indexed nonce reservations cover workspace and SMS writes in the dedicated store.

- [x] Start a ledger on an unlocked client with no readable financial seed. Verify encrypted writes, clean browser recovery and refusal of ordinary writes in the sealed pilot.
- [x] Rehearse encrypted expense entry and lost replies on Web and in WPF fixtures. Compute and save reconciled transactions, a daily balance, lifetime totals and the last completed week in Web.
- [x] Verify live private delivery, no echo, reconnect and revocation with two Chromium sessions against a separate Pusher app using a fictional schedule.
- [ ] Repeat on signed native clients, including actual SMS intake, OS key storage, locking and background behavior. Verify cross-device recovery from an independently pinned head and detect an omitted inbox tail.

- [x] Support explicit selection of the encrypted profile in the issuer, Web entry point and native clients. Reject readable financial API requests in that profile and require separate store provisioning.
- [x] Protect queued Android bank and utility receipts and manual balance refresh. Reuse the client ledger and billing rules. Reconcile daily gaps and both scheduled and manual report periods on explicit Web confirmation.

Remaining product and acceptance work includes the following.

- Verify actual Android receipt, locked queue, offline retry and provider delivery. Plan an approved transition for existing relay users and deployed old clients.
- Complete ordinary financial module editing and native report generation. Locked clients defer calculations. Unattended delivery and historical catch-up beyond the supported periods remain open.
- Minimize email and notification content. Require informed opt-in for any disclosure to AI or external services. Check logs, diagnostics and delivery retries for sensitive fields.
- Verify direct encrypted portal and native Pusher delivery, retry, deduplication, reconnect and revocation on signed candidates. Preserve supported compact events only where authorized. Keep financial contents off public channels.

## Phase 4 · Extend protection to personal information

All registered personal document slots participate in the same encrypted copy and deletion tests. The [inventory](docs/security-v2-shadow.md#data-paths-and-access) identifies background and disclosure needs. File bodies, local-only data and end-to-end multi-device workflows are still outstanding.

Inventory fasting and health history, notes, schedules and other personal modules. Classify sensitive fields, define background access needs, and repeat the migration, recovery and multi-device acceptance checks for each module.
