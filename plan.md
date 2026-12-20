# Security V2 encryption roadmap

Security V2 authentication shipped in Life v3.0.0. The vault work below has a separate rollout. No production vault creation, financial migration, legacy credential retirement or deployment is authorized by this plan.

## Phase 1 · Vault access and recovery

Implemented for the isolated HTTPS pilot. See the [test guide](docs/security-v2-review.md#phase-1-vault-pilot) and [Security V2 README](security-v2/README.md).

- The Life Issuer portal creates one random vault key. AES-256-GCM protects two copies, one under the locally derived unlock key and one under a separately saved recovery key.
- WPF, Web, Android and Tauri support explicit unlock and lock. Device enrollment and session renewal never unlock the vault. The vault key stays in client memory for at most five minutes.
- Password or Secret Key changes preserve the vault key. Account recovery requires the account recovery code and the independent vault recovery key once a vault exists. Credential replacement revokes sessions and trusted devices. Losing both ways to open the vault can permanently prevent recovery.
- Financial documents, offline queues, caches, reports and notifications retain their current formats. Phase 1 does not encrypt existing records.

### Before enabling any production vault

- [ ] Verify the native UI on isolated Windows 11 and Android devices. Cover enrollment, backgrounding, sleep, automatic lock, revoked devices, network interruption and updates. Keep real Google acceptance separate.
- [ ] Rehearse a clean-device restore after losing all enrolled devices. Restore the issuer database from backup and verify both recovery factors, the vault key and an encrypted test record.
- [ ] Review recovery-key loss, compromise, rotation, backup retention, client integrity and rollback to older issuers. Credential replacement alone cannot revoke a copied key or old ciphertext.
- [ ] Test interrupted and concurrent credential changes, including a lost success response. Review the protocol independently and obtain separate production approval.

## Phase 2 · Encrypt financial documents and local copies

Start with WPF and the shared record contract. Use synthetic records in the isolated pilot. Build Phase 3 replacements for server computations before switching their inputs to ciphertext.

1. Inventory all copies of bank balance observations, expenses, transactions, salary and income, savings, deposits, loans, bills, logs, summaries and achievements. Include historical generations, replicas, report payloads, SMS queues and browser storage. A balance can be reconstructed from other records.
2. Define versioned authenticated envelopes and a key rotation policy. Bind records to account, purpose, record identity, key epoch and revision. Authenticate ordering, deletions and batch completeness. Document which routing metadata remains visible.
3. Port reads and writes across WPF, Web, Android and Tauri. Encrypt pending writes, merge bases and offline snapshots. Preserve operation IDs, conflict handling and unsynced edits. Prevent older clients from overwriting encrypted data.
4. Rehearse a shadow migration. Compare decrypted results and exact financial totals, exercise late SMS and offline edits, corrupt a test copy to verify rejection, then restore from backup on a clean device. Verify database exports and replicas contain no readable protected values.
5. Stop before any real migration. Require an approved write freeze, fresh verified recovery point, compatible rollback path and explicit retention and deletion decisions.

## Phase 3 · Remove server dependencies on plaintext

- Parse bank SMS on authorized Android devices. Design an encrypted queue for locked or offline devices and a compatible transition for existing relays.
- Move financial calculations, summaries, Quick Commands and scheduled reports to authorized clients. Decide how jobs behave when every device is locked or offline.
- Minimize email and notification content. Require informed opt-in for any disclosure to AI or external services. Check logs, diagnostics and delivery retries for sensitive fields.
- Persist encrypted changes before sending Pusher invalidations. Retain failed deliveries, deduplicate operation IDs and refresh on reconnection. Preserve supported compact events only where authorized. Keep financial contents off public channels.

## Phase 4 · Extend protection to personal information

Inventory fasting and health history, notes, schedules and other personal modules. Classify sensitive fields, define background access needs, and repeat the migration, recovery and multi-device acceptance checks for each module.
