# Life App v3.0.0

Life App v3.0.0 brings Security V2 sign-in to Android Direct, Google Play, Windows WPF, Tauri Desktop, and Web.

- Sign in with a password and Secret Key using OPAQUE. Android verifies Google ownership against the three approved accounts before Life sign-in.
- Devices use separate renewable sessions and secure local credential storage. Remove a lost device or an approved Google identity from the owner portal. Keep the account recovery code separately.
- Private Pusher subscriptions send updates to authorized clients. A document event carries its identifier so clients fetch the saved copy through authenticated endpoints. Private production sync is enabled once the installed clients are ready.
- Android preserves its application ID and increasing version codes. Android and Windows updates continue through the existing signed distribution channels. Legacy sign-in and the SMS relay have a controlled compatibility window during rollout.

The AES-256-GCM vault infrastructure ships with this version. Existing balances, SMS receipts, transactions and derived reports stay in their current storage. Real financial encryption requires a separate migration. The independent audit and separate commercial release infrastructure are deferred.
