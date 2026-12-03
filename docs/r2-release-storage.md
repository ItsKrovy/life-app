# R2 release storage

The Windows WPF and Android release workflows use the `software-releases` bucket. Both check the full bucket inventory before uploading, publish verified packages in Standard storage, and conditionally promote the live manifest. The existing Pusher announcements follow publication.

## Retention

- **Windows.** Keep the signed `desktop-v2/latest.json`, the current installer, its SHA-256 file and the Velopack full update package. Keep the same files for the four prior successful release directories recorded in the signed manifest, when available.
- **Android.** Keep `android/latest.json`, its APK, and the previous successful APK recorded in the same manifest. Each promotion records the previously live APK. Older Android manifests omit this field. While one is live, maintenance preserves every plausible predecessor with both a lower version code and a lower version name. The first successful release using this policy records a confirmed predecessor and lets later maintenance evaluate older APKs.
- **Grace period.** Other recognized packages become eligible after 30 days by default. Age comes from R2's object modification time, measured from the newest recognized object in a Windows publication attempt or from the individual Android APK. This includes superseded releases and packages uploaded by failed or interrupted publications. A group with an unknown timestamp is kept.
- **Deletion safeguards.** Only exact versioned package keys under `desktop-v2/packages/` and `android/packages/` qualify. Other keys still count toward the storage limit. Maintenance verifies the live manifest and checks that its active objects are present, then re-reads the manifest before each deletion batch. If a platform's manifest is invalid, changes, or is missing while packages exist, cleanup stops for that platform. The summary reports confirmed deletions and any errors. Rerunning starts from a fresh inventory.

## Running maintenance

**Maintain R2 release storage** runs on `master` every Monday at 03:23 UTC (11:23 in Ulaanbaatar). Both release workflows and maintenance share the same GitHub Actions concurrency queue. Use these workflows for bucket writes, and let any runs from before the shared queue was introduced finish before enabling maintenance. Direct R2 writers and older workflow revisions run outside that queue.

1. Open **Actions → Maintain R2 release storage → Run workflow** and select `master`.
2. Leave **Report eligible deletions without modifying R2** checked to run a dry run. The run log lists candidate keys. Clear it to apply the retention policy manually.
3. Open the job's **Summary** for actual listed bytes and object counts for the bucket and each platform, protected release versions, eligible and deleted object counts, and reclaimed bytes. After an uncertain delete response, the summary only credits confirmed deletions. A fresh dry run reconciles the inventory.

The check warns above 7 GB (7,000,000,000 bytes), including when a planned release would cross that warning level. If an upload would exceed the publication limit, the workflow reclaims eligible packages across the two platforms when that can make the release fit. If the release still cannot fit safely, the workflow fails before uploading. The publish summary shows the listed inventory and the estimated peak with the new files.

## GitHub Actions configuration

| Setting | Kind | Purpose |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Existing secret | Cloudflare account hosting the bucket |
| `DESKTOP_R2_ACCESS_KEY_ID`, `DESKTOP_R2_SECRET_ACCESS_KEY` | Existing secrets | R2 S3 credentials scoped to `software-releases`, with object read/write access for listing, reading, uploading and deleting packages |
| `DESKTOP_RELEASE_PUBLIC_KEY` | Existing variable | Base64 DER RSA public key used to verify the Windows manifest during maintenance and preflight |
| `R2_RELEASE_GRACE_DAYS` | Optional variable | Positive whole days, default `30` |
| `R2_STORAGE_LIMIT_BYTES` | Optional variable | Positive whole bytes across the bucket, default `8000000000` (8 GB) |

Maintenance needs GitHub `contents: read` for checkout. Android publishing still uses `contents: write` to record release tags. The release signing keys and notification credentials stay in their existing workflows. [R2 API tokens](https://developers.cloudflare.com/r2/api/tokens/)

## Storage estimates and billing

The public release manifests showed 87,119,224 bytes for the Windows installer and 79,488,376 bytes for the full update package, plus a small checksum file. The Android APK was 2,838,932 bytes. At those sizes, five Windows releases and two Android releases take about **0.84 GB**. With roughly one release per platform per week, the grace period and weekly cleanup can bring the package inventory to about **1.02 GB** at its peak, before failed uploads and other objects. A maintenance dry run measures the actual bucket.

As of December 3, 2026, Cloudflare's Standard free tier includes 10 GB-month of storage, 1 million Class A operations and 10 million Class B operations per month. Standard overages are $0.015 per GB-month, $4.50 per million Class A operations and $0.36 per million Class B operations. Direct R2 egress is free. Storage billing averages daily peaks, and Infrequent Access has separate pricing and retrieval fees. [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)

The repository limit covers new publications through these workflows and measures only this bucket's listed objects. Other buckets, external writers, and request volume can generate charges. In particular, public download traffic can incur Class B charges when requests reach R2. Keep release objects in Standard and review bucket settings for automatic expirations or tier transitions that can affect live packages. [R2 object lifecycle rules](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)

Review the bucket's storage and request charts in **R2 → software-releases → Metrics**. Enable a low account-wide budget alert from the R2 overview or **Billing → Billable Usage** on eligible accounts. Where Cloudflare offers product-level billable usage notifications for your account, enable those as well. Alerts inform you of usage and spending. [R2 metrics](https://developers.cloudflare.com/r2/platform/metrics-analytics/) · [Cloudflare billing notifications](https://developers.cloudflare.com/billing/understand/usage-based-billing/) · [Budget alerts from the R2 overview](https://developers.cloudflare.com/changelog/post/2026-06-04-billable-usage-product-sidebar/)
