# Life App v3.0.0

Draft for the coordinated Stage A release. Legacy credential retirement and balance encryption each have their own approval and rollout.

## Sign-in and device access

- Life uses a dedicated HTTPS authorization service. The account password and the locally generated Secret Key are checked through OPAQUE. Web sign-in creates a protected browser session, and Android and Windows use separate device grants.
- Android checks Google ownership before opening the Life sign-in screen. Each approved Google account is enrolled individually. Device authorization still requires the Life credentials and the appropriate approval.
- Devices can renew and rotate their grants. The owner portal can revoke individual devices and remove Google identities. Android stores its refresh grant with Android Keystore. WPF and Tauri use Windows Credential Manager. Account recovery uses a separate recovery code.

## Private synchronization

- Signed-in clients subscribe to authorized Pusher channels. Document events carry identifiers so that clients fetch updated data through authenticated endpoints. Clients also refresh when they resume or reconnect.
- A revoked device loses future invalidations and its live connection can be terminated. Durable sync and revocation work can retry when a provider is temporarily unavailable.

## Development and release security

- Financial rehearsals run in a loopback-only sandbox with disposable credentials and separate app and authority databases. The sandbox verifies its database target and HTTPS identity before sending fixture SMS messages.
- Release approval binds the source commit and artifact digests to the destination. Platform installers and updates retain their signing identities, and each rollout is verified before release announcements.

## Initial financial encryption

- After separate Stage C approval, the balance migration will encrypt bank balance observations with a separate vault key. An unlocked client will verify the encrypted inventory and reconstruct daily balances, including late observations. Vault recovery uses separately held decryption material.
- Stage C covers only the verified balance inventory approved for migration. Other receipts, reports, legacy copies, and backups follow their own retention and migration rules.

## Versions and updates

Life App v3.0.0 is the synchronized stable version for Android on Google Play, Android Direct, Windows WPF, Tauri Desktop, and Web. Android retains its application ID and increasing version codes. Windows updates continue through the installed client's signed update channel. Update and recovery availability depend on completing the applicable rollout for each platform.
