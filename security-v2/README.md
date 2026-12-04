# Security V2 fictional-data lab

The lab is outside the production web, mobile, desktop and coordinator build trees. Use its generated fixtures. It needs no application database URL, Google account, real financial record, or production secret. The [architecture audit and rollout plan](../docs/security-v2.md) describes the intended production changes and approval gates.

The [staging and enrollment guide](../docs/security-v2-staging.md) covers the separate phone and development environments, the signed Android APK, and the staging Windows client. Run `npm run test:staging` for the real Postgres and browser integration test.

## Run the checks

Run on x64 Linux or WSL with Node.js 24, Rust, JDK 21 and the .NET 10 SDK. The optional Windows .NET executable works from WSL. The browser check uses Playwright Chromium. The database check starts a temporary local Postgres cluster and removes its databases and files when it finishes. The lockfiles pin the lab dependencies.

```bash
cd security-v2
npm ci
npm test
npx playwright install chromium
cargo build --locked --release --manifest-path rust/Cargo.toml
npm run test:interop
bash interop/verify-platforms.sh
```

If your SDK is Windows .NET under WSL, set `SECURITY_LAB_DOTNET` to its absolute `dotnet.exe` path for `verify-platforms.sh`. The script maps only the fictional vector and output paths. The Gradle runner uses the existing Mobile Gradle wrapper with the standalone JVM project as its build root.

| Check | Evidence from this lab |
| --- | --- |
| Account and sessions | OPAQUE with both correct secrets, separate wrong-password and wrong-Secret-Key cases, wrong server proof, cross-challenge and expired replay, rate limiting, rotating refresh grants, logout and device revocation. |
| Google owner decisions | Three fictional subjects pass independently. Untrusted signature, issuer, audience, expiry and nonce are rejected, along with a verified but unauthorized subject. Enrollment requires a recent OPAQUE login, a one-time nonce and a verified expected email. The signed token fixtures use local test keys and Google's verification library. |
| Browser and native PAKE | Chromium performs real registration, login, WebCrypto and ciphertext exchange with the Node harness. The Rust probe and JS/WASM clients each authenticate to the Node OPAQUE server with a registration record produced by the other implementation. |
| Vault | WebCrypto, Kotlin/JVM and Windows .NET derive the same keys from exact UTF-8 input, open each other's AES-GCM envelopes and reject the wrong authenticated revision. The TypeScript checks also exercise tag, IV, key and metadata changes, input bounds, and negative and large monetary values. |
| Recovery and persistence | Re-derived keys recover fictional balance from the ciphertext backup. A fresh password and public salt locally rewrap the same vault key, and the harness replaces the OPAQUE record and wrapper together. The old password and open sessions lose access. A new key epoch can seal a distinct ciphertext. The database check rejects plaintext and duplicate IVs and verifies a logical snapshot and restored rows against the same SHA-256 digest before client decryption. |

The `opaque-ke` v4.0.1 upstream RFC vectors also passed from its [release source](https://github.com/facebook/opaque-ke/tree/v4.0.1). That test uses the upstream RFC parameters. The browser–native exchange tests the Life App lab's Argon2id profile.

## Source map

| Source | Responsibility |
| --- | --- |
| `vault.ts`, `kotlin/`, `dotnet/` | Account key derivation, authenticated envelopes and cross-platform runners. |
| `pake-client.ts`, `rust/` | OPAQUE client adapter and native wire compatibility probe. |
| `fictional-account.ts`, `owner.ts` | In-memory account, device and vault behavior, plus a Google ID token verification adapter. The adapter verifies live Google signatures only when explicitly invoked with a live token and audience. Lab tests invoke the trusted test certificate path. |
| `fictional-vault.sql`, `interop/`, `*.test.ts` | Local encrypted schema, compatibility checks, restore rehearsal and component tests. |

The vault test does not cover live backup integrity or mixed-version rollback. The Kotlin test runs on the JVM rather than Android hardware, and the Windows runner is independent of both shipping Windows apps. The PAKE probe uses a fictional stdin exchange and is unsuitable as a production binding. JavaScript strings and some library buffers cannot be reliably erased. This code has no production security review.
