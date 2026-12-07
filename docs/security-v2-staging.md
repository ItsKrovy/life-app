# Security V2 staging and owner enrollment

The staging APK is `security-v2/dist/Life-Security-Staging.apk`. Its Android application ID is `life.android.security.staging`. The separate production package is `life.android`. The APK uses its own signing certificate and connects only to a USB-forwarded local server. The launcher shows **Life Security · Туршилт**. The staging build requests no bank SMS permissions and has no financial endpoints.

## Create the two staging OAuth clients

1. Open [Google Auth Platform Clients](https://console.cloud.google.com/auth/clients?project=my-personal-app-5eb8d) and confirm that the selected project is `my-personal-app-5eb8d`.
2. Create a **Web application** client named **Life Security Staging Web**. Copy its **Client ID**. Android uses this public ID as the requested token audience and the server verifies it. This flow uses Android Credential Manager and does not use a Web redirect or client secret. [Google Android integration](https://developer.android.com/identity/sign-in/credential-manager-siwg-implementation)
3. Create an **Android** client named **Life Security Staging Android**. Enter the package `life.android.security.staging` and signing certificate SHA-1 `E6:99:D5:87:3E:5D:32:43:70:74:A4:1A:A3:AF:50:D0:09:AB:A5:3C`. You can verify the certificate against `security-v2/dist/android-signing.txt`. Use the same staging signing key for subsequent builds. [Google OAuth client instructions](https://support.google.com/cloud/answer/15549257)
4. If the project's configured audience requires test users, add the intended staging addresses through **Google Auth Platform → Audience**. Their production OAuth clients, publishing service account, WIF and signing keys are separate. If the project is restricted to an organization that excludes one of your accounts, stop at that setting and resolve the audience choice separately.

## Start the phone environment and install the APK

1. In WSL, save only the public Web client ID in the phone environment and start its server. Use the branch checkout on this machine.

   ```bash
   cd /home/adiya/projects/life-app/security-v2
   mkdir -p .staging/phone
   printf '%s\n' 'YOUR_WEB_CLIENT_ID.apps.googleusercontent.com' > .staging/phone/google-client-id.txt
   npm run staging -- phone
   ```

   The service requires Node.js 24. On this WSL machine it is installed at `/home/adiya/.nvm/versions/node/v24.21.0/bin`. Add that directory to your shell's `PATH` if the shell cannot find Node.

2. Open [the local enrollment portal](http://localhost:8787/). For the first registration, read the one-time bootstrap code directly from `security-v2/.staging/phone/bootstrap.txt` and enter it in the page. Choose a **staging-only** password, click **Secret Key үүсгэх**, and save that key offline before submitting. Use these two values in the staging clients only. The page derives the authentication input locally.
3. Connect the Samsung by USB, enable USB debugging for the test, and accept the prompt for this computer on the phone. In Windows PowerShell, identify the Samsung serial and install the staging APK using that serial explicitly.

   ```powershell
   $adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
   $apk = (wsl.exe wslpath -w /home/adiya/projects/life-app/security-v2/dist/Life-Security-Staging.apk).Trim()
   & $adb -P 55037 devices
   $serial = 'SAMSUNG_SERIAL_FROM_DEVICES'
   & $adb -P 55037 -s $serial install -r $apk
   & $adb -P 55037 -s $serial reverse tcp:8787 tcp:8787
   ```

## Verify the staging identities

1. Sign in to the local portal with the **staging-only** password and Secret Key. Under **Google эзэмшигчийн баталгаажуулалт**, enter the first Google email address and a recognizable label. Click **Холбох код үүсгэх**. The code can be presented once within five minutes and requires this web login to remain recent.
2. Open **Life Security · Туршилт** on the Samsung. Paste the code into **Холбох код (анхны бүртгэлд)**, then tap **Google-ээр нэвтрэх**. Select the exact account entered in the portal. Google's chooser handles consent. After verification, enter the staging-only password and Secret Key in the Android app.
3. Refresh the portal and confirm the label appears. The service stores the verified Google subject and label. The address only participates in the encrypted enrollment challenge. If you selected a different account or cancelled after submitting the code, sign in again to the portal if needed and issue a fresh pairing code.
4. Sign out of the staging Android app and repeat steps 1–3 for the second and third Google accounts. Once all three are listed, sign in with each account separately using an empty pairing-code field. Each one should unlock the app after the OPAQUE login. If another Google account is available, select it to verify the unauthorized screen.
5. Staging included a fourth, deliberately enrolled identity named `adiya random`. Verify it has an active device session before revoking the identity. Reopen the staging app to verify that the access and refresh grants are invalid. Select the same account to test rejection, then sign in with a primary identity to verify continued access. The production roster starts empty and has a three-identity limit.

## Development and verification

The independent synthetic development environment runs at [localhost:8788](http://localhost:8788/). In `security-v2`, run `npm run staging` to start it. The launcher creates a separate loopback Postgres cluster, OPAQUE server setup and staging credential state. It generates independent fictional login values in `.staging/development/fictional-login.json`, an owner-readable local file. The phone uses `.staging/phone` and a separate Postgres cluster. Neither service uses a production database URL or imports production runtime code.

| Component | Verification |
| --- | --- |
| Sessions and owner management | A real Postgres and Chromium test exercises web bootstrap, same-origin enforcement, HttpOnly cookies, OPAQUE login across a database reconnect, concurrent replay and refresh rotation, device scope, owner removal, expiration, and three fictional Google subjects with signed test tokens. |
| Android staging | The signed APK contains ARM64 and x86-64 builds of the pinned Rust adapter. The x86-64 JNI protocol exchange ran on a dedicated Android emulator. The signed app installed, reached the isolated service over ADB reverse forwarding, and stayed locked before enrollment. Android persists only the revocable refresh grant under a device-bound Keystore key and requires renewed owner verification after 24 hours. |
| Windows staging | `security-v2/windows` is a separate .NET 10 client. Its Rust DLL completed native OPAQUE login against the development database from Windows. The console prompts for local secret entry and revokes the staging session at exit. |
| Real Google and Samsung | The signed staging app passed the physical acceptance checks on the Samsung. See the review handoff for the later fourth-identity revocation check. |

Staging serves only a loopback origin. Keep the phone route on USB reverse forwarding. Before a production rollout, the HTTP adapter needs the approved HTTPS deployment, independent key and native bindings review, shared abuse controls, protected application route integration and a verified cutover plan. The current device gate evaluates Google ownership and authentication. Installation provenance would require a separate design. Balance migration is a later stage.
