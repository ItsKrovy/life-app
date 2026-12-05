# Life App v3.0.0 release preparation

**NO-GO for Stage A and the stable release.** Required acceptance, provider permission changes, independent review and production recovery evidence remain open. Stage B and Stage C require separate approvals. MacroDroid remains deferred.

## Stable publication

Build all stable artifacts from the approved source. Pair each digest with its channel and the build evidence. Keep acceptance artifacts off the public update feeds. Advance the live rollout only after the previous stage's recovery checkpoint and health checks pass.

| Channel | Stable metadata | Acceptance metadata and update boundary |
| --- | --- | --- |
| Android Play | `life.android`, version name `3.0.0`, next valid common stable code | Proposed `3.0.0-rc.1` on a dedicated invite-only closed test track, with a fresh code and an isolated issuer and hub. Never promote the acceptance AAB to production. |
| Android Direct | `life.android`, version name `3.0.0`, same stable code as Play. `Life-3.0.0.apk` and `android-v3.0.0`. | Separate test-signed builds use `life.android.security.pilot` and their own code sequence. Real Google acceptance requires a shipping-package APK signed with the approved Direct certificate and installed only on a dedicated test device. |
| Windows WPF | `LifeWpf`, Velopack stable `3.0.0`, `Life-WPF-3.0.0-x64-setup.exe`, SHA-256, full package and signed latest manifest. | `LifeWpfSecurityPilot` uses `security-pilot` and tests advancement from `3.0.1` to `3.0.2` on a local feed. The publisher receives the exact stable version. Local automatic patch selection uses the package's own filename and never advances stable from a pilot installer. |
| Tauri Desktop | `life.desktop`, app and NSIS version `3.0.0`, `desktop-v3.0.0`, updater signature and authenticated assets. | The interactive baseline passed at `3.0.0-rc.2`. Locally signed `rc.3` and `rc.4` exercise the updater under `life.desktop.security.pilot`. The stable updater manifest uses the original GitHub repository URL for installed clients and the canonical repository for release discovery in v3. |
| Web | Package and shell display `3.0.0`. Promote the exact, reviewed Vercel production deployment after acceptance. | Build and verify the approved candidate separately. The Security V2 branch remains disabled for auto-deploy. |

Use `v3.0.0` as the umbrella annotated Git tag and [the coordinated release notes](life-v3.0.0-release-notes.md) as its GitHub release body. Retain the established Android and Tauri platform tags for their consumers. WPF and Web are recorded in the umbrella release with their exact artifact or deployment identities. Publish the umbrella after each stable platform is verified. Keep the existing stable manifests serving prior releases until their approved replacements are ready.

Android Direct currently serves `2.0.70` with code `17801`. The December 5 shipping workflow verified Play Internal Testing at `17801`, and the prior Samsung check observed that code. The current Android Publisher request returned `403 ACCESS_TOKEN_SCOPE_INSUFFICIENT`. Treat `17802` as provisional until the current full Play inventory and pending releases are verified. Before building the restricted candidate, check Play's App Bundle Explorer and every active track, Direct's current manifest, local and remote reservations, and any in-flight release. The candidate must be above every occupied code. Repeat the check for the stable release and choose a higher code than the restricted candidate. Keep the current Android signer and Play signing lineage and test an in-place update to stable on the supported cohorts.

## Restricted Android approval packet

| Field | Required value |
| --- | --- |
| Source and build | Full source commit, pinned build evidence and locked native libraries. |
| Package and version | `life.android`, `3.0.0-rc.1`, newly verified available version code. |
| Artifacts | Upload-signed Play AAB and signed Direct APK, each with byte count, SHA-256 and observed signing certificate SHA-256. Keep the AAB upload certificate distinct from the delivered certificate evidence. |
| Destination | Proposed Play closed track `life-v3-security-v2`, with a dedicated Play Store tester identity that is absent from the working Samsung. Record the actual track ID, tester count and opted-in test AVD before approval. The three Life OAuth accounts are tested separately from Play track membership. Direct stays in an ACL-restricted local handoff. |
| Network | Exact verified acceptance issuer and hub HTTPS origins, signed Google tokens for the approved Web audience, newly initialized isolated authority and app stores, and an optional separate Pusher Channels test application. |
| Expected behavior | The owner gate verifies the Google identity, then asks for the Life credentials. The three intended accounts pass individually. A revoked or unlisted identity cannot obtain a grant. Cancelling keeps any existing valid grant. Check offline lock, reconnect, and session rotation. |
| Exclusions | Production rollout, existing Play and Direct users, R2 stable manifests, GitHub release tags, stable announcements and the owner's installed production package stay outside this approval. |

The local public certificate inspection matched the recorded Direct certificate and Play upload fingerprint, both `F38EF51812F860F49F93FE5F56FEB2B992900D0293A49FE1CE756B2F07E5E5EC`. The older local Gradle signing properties point to an absent store path. Keep the existing key under separate owner-controlled custody and use the independently administered signer after freezing trusted TLS acceptance origins and selecting an available code. Build without signing material. Ask for Play upload approval only after producing and verifying the signed AAB and its digest. Inspect Play-generated APKs for active signer groups, including the Android 12 and Android 13+ cohorts if Play App Signing lists a key upgrade, before approving tester rollout. The verified current OAuth package binding is `life.android` with SHA-1 `70:51:E8:76:B1:6B:BA:DE:8F:B0:01:94:2E:A9:80:E6:1F:35:97:32`. [Google Play App Signing](https://developer.android.com/studio/publish/app-signing)

From the reviewed build checkout without platform signing material, set the pinned SDK, NDK and JDK paths and run the following with the verified acceptance origins, public audience and reserved code.

```bash
security-v2/production/build-android-native.sh mobile/app/build/security-v2-jni
mobile/gradlew -p mobile --no-daemon :app:assembleDirectRelease :app:bundlePlayRelease \
  -PversionName=3.0.0-rc.1 -PversionCode="$candidate_code" \
  -PsecurityV2Issuer="$acceptance_issuer" -PsecurityV2Hub="$acceptance_hub" \
  -PsecurityV2GoogleClientId="$web_audience"
```

Hash the unsigned artifacts and hand them to the independent signer. Verify the final Direct APK with `apksigner verify --print-certs`, its package and versions with `aapt2 dump badging`, and the Play AAB with `jarsigner -verify` plus `keytool -printcert -jarfile`. Compare the upload fingerprint to its approved certificate. Hash both signed artifacts and approve the exact AAB and restricted track. For Play, confirm the delivered package, version, installer and effective signing fingerprint from the opted-in device. Use the existing acceptance procedure for the three real Google accounts. [On-device evidence](security-v2-final-integration.md#android-oauth-and-on-device-acceptance)

## Release and rollback approvals

1. Rehearse the publisher with separate provider resources and an owner-controlled signer, then review and separately approve the release permission cutover. Keep the versioned provider recovery points and previous signed artifacts. Run the live denial checks after applying the exact approved change set.
2. Obtain Stage A approval to deploy production authentication and verify the three Google owners. Keep the current production relay and legacy authentication during this stage. Roll back to the reviewed compatible Web deployment and stop issuing new V2 grants if necessary.
3. Under Stage A compatibility, release the synchronized stable artifacts, verify update and installation from the preceding versions, and publish the umbrella GitHub release and notes. The Play stable code must exceed the restricted test build's code. Reserve it above every occupied or pending code in both distributions.
4. Obtain Stage B approval after every client and approved machine uses the new credentials. Test the required policies first, then retire the legacy credentials in the approved window. Verify the rollback configuration and safe compatibility window separately.
5. Obtain Stage C approval after the independent encryption review, a fresh backup and observed disposable restore, and verification of receipt ordering and all dependent projections. Preserve new encrypted records if rolling back. Keep the repaired storage coordinator heads and the rotated SMS credential outside the release operation.

[Cutover and restore procedure](security-v2-cutover.md) · [Independent review handoff](security-v2-independent-review.md) · [Release approval](security-v2-release-approval.md)
