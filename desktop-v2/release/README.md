# Life for Windows releases

The **Release Life for Windows (WPF)** workflow runs on `master` after WPF or shared
fasting changes and supports manual patch, minor and major releases. The first patch
is `0.1.7`, following the last local NSIS installer, `0.1.6`. After that, the workflow
derives the version from the signed R2 manifest. Re-running a published job retries
its notification with the same version.

The workflow builds and tests with .NET 10 on Windows. It verifies the public
SHA-256 and size of every upload, then commits `desktop-v2/latest.json` with an
R2 conditional write. A release directory is immutable and unique to the publishing
attempt. Cleanup retains the current and four previous published release directories
and every directory written in the last 30 days. The feed uses full x64 packages.

## One-time configuration

| Location | Name | Value |
| --- | --- | --- |
| GitHub Actions secret | `CLOUDFLARE_ACCOUNT_ID` | Existing Cloudflare account ID |
| GitHub Actions secrets | `DESKTOP_R2_ACCESS_KEY_ID`, `DESKTOP_R2_SECRET_ACCESS_KEY` | R2 S3 object read/write credentials scoped to `software-releases` |
| GitHub Actions secret | `DESKTOP_RELEASE_SIGNING_KEY` | PEM-encoded RSA private key for signing manifests |
| GitHub Actions secret and Vercel Production environment | `RELEASE_WEBHOOK_SECRET` | Same random secret, at least 32 characters |
| GitHub Actions variable and Vercel Production environment | `DESKTOP_RELEASE_PUBLIC_KEY` | Base64-encoded DER SubjectPublicKeyInfo for the matching RSA key |
| GitHub Actions variable | `DESKTOP_RELEASE_ENABLED` | Set to `true` when the initial release is authorized |

The existing Cloudflare Workers API token is used by the Storage Coordinator
workflow. This release workflow requires S3 credentials for the conditional writes.
The Vercel route uses the existing `DATABASE_URL` and `PUSHER_*` environment values.
It initializes a private notification receipt table through the existing database
schema setup. [R2 credentials](https://developers.cloudflare.com/r2/api/tokens/) · [R2 conditional writes](https://developers.cloudflare.com/r2/api/s3/conditional-operations/)

Generate the release keys in a secure local directory and store the private key
in GitHub Secrets and a secure backup. Installed apps pin the public half.

```sh
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out desktop-release.pem
openssl pkey -in desktop-release.pem -pubout -outform DER | openssl base64 -A
openssl rand -hex 32
```

The manifest signature protects automatic updates. For a Windows publisher
signature on the initial setup and binaries, configure a trusted Authenticode
certificate or managed signing service on the Windows runner. Set the optional
`DESKTOP_AUTHENTICODE_SIGN_TEMPLATE` Actions variable to the Velopack signing
command containing `{{file}}`. Configure any signing-provider credentials in
GitHub Secrets and expose them only to the packaging step. A signed installer
can be checked with `Get-AuthenticodeSignature`. [Velopack code signing](https://docs.velopack.io/packaging/signing)

On Cloudflare, bypass cache for the exact path `/desktop-v2/latest.json` on
`download.glpzghoo.space`. Leave the versioned package paths cacheable.
For the permanent link on the download domain, create a 302 Redirect Rule
matching host `download.glpzghoo.space` and exact path `/desktop-v2/download`
with destination `https://glpzghoo.vercel.app/api/releases/download`.
The web endpoint reads the signed manifest and redirects to the versioned R2
installer. [Cloudflare cache rules](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/) · [Cloudflare single redirects](https://developers.cloudflare.com/rules/url-forwarding/single-redirects/)

## Publish and verify

1. Deploy the web routes and Vercel environment variables. Run **Build Life for
   Windows (WPF)** manually for the unsigned installer and isolated update test.
2. Once authorized, set `DESKTOP_RELEASE_ENABLED=true` and manually run
   **Release Life for Windows (WPF)** on `master` with the desired increment.
   Confirm the job summary links to the installer and the webhook step succeeds.
3. Download from `https://download.glpzghoo.space/desktop-v2/download` after the
   redirect rule is configured. The web fallback is
   `https://glpzghoo.vercel.app/api/releases/download`.
4. Install the release on a Windows test PC. Connect Life so the app can subscribe
   to Pusher. Publish a second authorized release with the app running. In
   **Settings → App updates**, confirm it downloads and offers **Restart to update**.
   Leave a heater edit open to verify restart waits. Save the edit, then use the
   restart button or **Quit Life** in the tray and check the installed version.
5. To test a missed event, disconnect the test PC before publishing and reconnect
   or restart it after publication. Use **Check for updates** for a manual retry.

The local Windows fixture uses a separate application ID and a loopback feed.
It verifies signature rejection, a failed download, recovery without an
announcement, duplicate suppression, and installation after exit.

## Recovery

- **Build or upload fails before the manifest commits.** Re-run the workflow.
  The last published version remains the source of truth. Old partial uploads
  become eligible for cleanup after 30 days.
- **Notification fails after publication.** Re-run the same workflow. Startup,
  reconnect and manual checks use the signed R2 feed independently of Pusher.
- **A published version is defective.** Build known-good source as a higher
  version so installed clients move forward. Keep the current manifest object
  in R2 as the version ledger. For an urgent pause, temporarily block the public
  manifest path while preparing the fix. Remove the block after the corrected
  manifest is committed and re-run that job to verify public visibility and
  deliver the notification. The app rechecks the signed manifest before applying
  a staged package. Disabling `DESKTOP_RELEASE_ENABLED` pauses future releases.
- **The signing key is lost or compromised.** Pause publishing and distribute
  a new trusted installer with a replacement public key. Existing installations
  pin the original key and need the replacement installer.
