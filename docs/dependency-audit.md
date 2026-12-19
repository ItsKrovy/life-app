# Dependency audit · 2026-12-19 UTC

The tables compare direct dependencies with the registry versions available during the audit. npm uses the publisher’s `latest` tag, including Nitro and embedded-postgres on their existing prerelease channels. Cargo, Maven and NuGet use stable releases. The root npm manifest only dispatches scripts. Lockfiles record transitive resolutions. Compose libraries follow the BOM.

## Findings and compatibility limits

All six npm projects returned zero findings from `npm audit`. The Windows .NET 10 SDK reported no vulnerable packages in the WPF solution, including transitive dependencies. Web pins css-what 8.1.0 globally and esbuild 0.28.2 for @esbuild-kit/core-utils. The coordinator keeps undici at 6.29.2 within the range supported by @vercel/blob 3.0.0. The Security V2 pilot retains PostgreSQL 18 for existing data directories. Moving those to 19 needs a [major-version upgrade](https://www.postgresql.org/docs/current/upgrading.html).

[OSV](https://osv.dev/) matched six advisories across the Cargo lockfiles. The scan also covered the resolved Gradle runtime coordinates and the NuGet package and tool. A match identifies a dependency for review. It does not establish reachability.

- [crypto-bigint 0.5.5](https://osv.dev/vulnerability/RUSTSEC-2026-0387) and [curve25519-dalek 4.1.3](https://osv.dev/vulnerability/RUSTSEC-2026-0620) require upstream updates. The fixed lines start at 0.7.6 and 5.1.0 respectively. [opaque-ke 4.0.1](https://docs.rs/crate/opaque-ke/4.0.1) and its dependencies constrain these versions. Its interfaces also require the existing Argon2, rand_core and SHA-2 generations. Recheck native interoperability when a compatible release ships.
- Maintenance notices cover [chrono](https://osv.dev/vulnerability/RUSTSEC-2026-0543), [zbus_names](https://osv.dev/vulnerability/RUSTSEC-2026-0371), [zvariant](https://osv.dev/vulnerability/RUSTSEC-2026-0370) and [zvariant_derive](https://osv.dev/vulnerability/RUSTSEC-2026-0372). No patched versions were listed.

## WPF

| Package | Previous | Selected | Registry |
|---|---|---|---|
| [Velopack](https://www.nuget.org/packages/Velopack) | 1.2.161 | 1.2.161 | 1.2.161 |
| [vpk](https://www.nuget.org/packages/vpk) | 1.2.161 | 1.2.161 | 1.2.161 |

## desktop-v2/release/package.json

| Package | Previous | Selected | Registry |
|---|---|---|---|
| [@aws-sdk/client-s3](https://registry.npmjs.org/@aws-sdk/client-s3/latest) | 3.1176.0 | 3.1194.0 | 3.1194.0 |

## desktop/package.json

| Package | Previous | Selected | Registry |
|---|---|---|---|
| [@playwright/test](https://registry.npmjs.org/@playwright/test/latest) | 1.64.0 | 1.66.1 | 1.66.1 |
| [@tauri-apps/cli](https://registry.npmjs.org/@tauri-apps/cli/latest) | 2.12.2 | 2.13.1 | 2.13.1 |

## security-v2/package.json

| Package | Previous | Selected | Registry |
|---|---|---|---|
| [@serenity-kit/opaque](https://registry.npmjs.org/@serenity-kit/opaque/latest) | 1.1.0 | 1.1.0 | 1.1.0 |
| [@types/node](https://registry.npmjs.org/@types/node/latest) | 24.10.1 | 26.6.12 | 26.6.12 |
| [@types/pg](https://registry.npmjs.org/@types/pg/latest) | 8.23.1 | 8.23.1 | 8.23.1 |
| [embedded-postgres](https://registry.npmjs.org/embedded-postgres/latest) | 18.4.0-beta.17 | 18.7.0-beta.19 | 19.0.0-beta.20 |
| [esbuild](https://registry.npmjs.org/esbuild/latest) | 0.28.2 | 0.28.2 | 0.28.2 |
| [google-auth-library](https://registry.npmjs.org/google-auth-library/latest) | 11.3.4 | 11.4.1 | 11.4.1 |
| [playwright](https://registry.npmjs.org/playwright/latest) | 1.64.0 | 1.66.1 | 1.66.1 |
| [postgres](https://registry.npmjs.org/postgres/latest) | 3.4.9 | 4.3.0 | 4.3.0 |
| [typescript](https://registry.npmjs.org/typescript/latest) | 5.9.3 | 7.1.2 | 7.1.2 |

## storage-coordinator/package.json

| Package | Previous | Selected | Registry |
|---|---|---|---|
| [@cloudflare/vitest-plugin](https://registry.npmjs.org/@cloudflare/vitest-plugin/latest) | 1.10.3 | 1.13.0 | 1.13.0 |
| [@types/node](https://registry.npmjs.org/@types/node/latest) | 20.19.43 | 26.6.12 | 26.6.12 |
| [@vercel/blob](https://registry.npmjs.org/@vercel/blob/latest) | 2.8.1 | 3.0.0 | 3.0.0 |
| [tsx](https://registry.npmjs.org/tsx/latest) | 4.23.15 | 4.23.16 | 4.23.16 |
| [typescript](https://registry.npmjs.org/typescript/latest) | 5.9.3 | 7.1.2 | 7.1.2 |
| [vitest](https://registry.npmjs.org/vitest/latest) | 4.1.12 | 5.1.2 | 5.1.2 |
| [wrangler](https://registry.npmjs.org/wrangler/latest) | 4.171.0 | 4.176.0 | 4.176.0 |

## web-v2/package.json

| Package | Previous | Selected | Registry |
|---|---|---|---|
| [@base-ui/react](https://registry.npmjs.org/@base-ui/react/latest) | 1.10.0 | 1.10.0 | 1.10.0 |
| [@fontsource-variable/manrope](https://registry.npmjs.org/@fontsource-variable/manrope/latest) | 5.3.2 | 5.3.2 | 5.3.2 |
| [@phosphor-icons/react](https://registry.npmjs.org/@phosphor-icons/react/latest) | 2.1.10 | 2.1.10 | 2.1.10 |
| [@playwright/test](https://registry.npmjs.org/@playwright/test/latest) | 1.64.0 | 1.66.1 | 1.66.1 |
| [@types/node](https://registry.npmjs.org/@types/node/latest) | 24.19.5 | 26.6.12 | 26.6.12 |
| [@types/react](https://registry.npmjs.org/@types/react/latest) | 19.3.4 | 19.3.4 | 19.3.4 |
| [@types/react-dom](https://registry.npmjs.org/@types/react-dom/latest) | 19.3.0 | 19.3.0 | 19.3.0 |
| [cmdk](https://registry.npmjs.org/cmdk/latest) | 1.1.1 | 1.1.1 | 1.1.1 |
| [react](https://registry.npmjs.org/react/latest) | 19.3.1 | 19.3.1 | 19.3.1 |
| [react-dom](https://registry.npmjs.org/react-dom/latest) | 19.3.1 | 19.3.1 | 19.3.1 |
| [recharts](https://registry.npmjs.org/recharts/latest) | 3.11.3 | 3.11.3 | 3.11.3 |
| [sonner](https://registry.npmjs.org/sonner/latest) | 2.0.8 | 2.0.8 | 2.0.8 |
| [typescript](https://registry.npmjs.org/typescript/latest) | 5.9.3 | 7.1.2 | 7.1.2 |
| [vite](https://registry.npmjs.org/vite/latest) | 8.4.4 | 8.4.4 | 8.4.4 |

## web/package.json

| Package | Previous | Selected | Registry |
|---|---|---|---|
| [@fontsource-variable/geist](https://registry.npmjs.org/@fontsource-variable/geist/latest) | 5.3.0 | 5.3.1 | 5.3.1 |
| [@fontsource-variable/geist-mono](https://registry.npmjs.org/@fontsource-variable/geist-mono/latest) | 5.3.0 | 5.3.1 | 5.3.1 |
| [@fontsource-variable/manrope](https://registry.npmjs.org/@fontsource-variable/manrope/latest) | 5.3.2 | 5.3.2 | 5.3.2 |
| [@phosphor-icons/react](https://registry.npmjs.org/@phosphor-icons/react/latest) | 2.1.10 | 2.1.10 | 2.1.10 |
| [@playwright/test](https://registry.npmjs.org/@playwright/test/latest) | 1.64.0 | 1.66.1 | 1.66.1 |
| [@radix-ui/react-dialog](https://registry.npmjs.org/@radix-ui/react-dialog/latest) | 1.3.1 | 1.3.6 | 1.3.6 |
| [@radix-ui/react-label](https://registry.npmjs.org/@radix-ui/react-label/latest) | 2.1.17 | 2.1.21 | 2.1.21 |
| [@radix-ui/react-scroll-area](https://registry.npmjs.org/@radix-ui/react-scroll-area/latest) | 1.4.0 | 1.4.5 | 1.4.5 |
| [@radix-ui/react-select](https://registry.npmjs.org/@radix-ui/react-select/latest) | 2.4.1 | 2.5.1 | 2.5.1 |
| [@radix-ui/react-separator](https://registry.npmjs.org/@radix-ui/react-separator/latest) | 1.2.0 | 1.2.4 | 1.2.4 |
| [@radix-ui/react-slider](https://registry.npmjs.org/@radix-ui/react-slider/latest) | 1.6.1 | 1.7.1 | 1.7.1 |
| [@radix-ui/react-slot](https://registry.npmjs.org/@radix-ui/react-slot/latest) | 1.5.0 | 1.5.4 | 1.5.4 |
| [@radix-ui/react-switch](https://registry.npmjs.org/@radix-ui/react-switch/latest) | 1.4.1 | 1.4.6 | 1.4.6 |
| [@radix-ui/react-tabs](https://registry.npmjs.org/@radix-ui/react-tabs/latest) | 1.2.1 | 1.2.6 | 1.2.6 |
| [@radix-ui/react-tooltip](https://registry.npmjs.org/@radix-ui/react-tooltip/latest) | 1.4.1 | 1.5.1 | 1.5.1 |
| [@tailwindcss/vite](https://registry.npmjs.org/@tailwindcss/vite/latest) | 4.3.3 | 4.3.5 | 4.3.5 |
| [@tanstack/react-router](https://registry.npmjs.org/@tanstack/react-router/latest) | 1.170.42 | 1.171.0 | 1.171.0 |
| [@tanstack/react-router-devtools](https://registry.npmjs.org/@tanstack/react-router-devtools/latest) | 1.167.2 | 1.167.5 | 1.167.5 |
| [@tanstack/react-start](https://registry.npmjs.org/@tanstack/react-start/latest) | 1.168.61 | 1.170.1 | 1.170.1 |
| [@tanstack/react-table](https://registry.npmjs.org/@tanstack/react-table/latest) | 9.3.1 | 9.3.1 | 9.3.1 |
| [@tesseract.js-data/eng](https://registry.npmjs.org/@tesseract.js-data/eng/latest) | 1.0.0 | 1.0.0 | 1.0.0 |
| [@types/node](https://registry.npmjs.org/@types/node/latest) | 20.19.43 | 26.6.12 | 26.6.12 |
| [@types/react](https://registry.npmjs.org/@types/react/latest) | 19.3.0 | 19.3.4 | 19.3.4 |
| [@types/react-dom](https://registry.npmjs.org/@types/react-dom/latest) | 19.3.0 | 19.3.0 | 19.3.0 |
| [@vercel/blob](https://registry.npmjs.org/@vercel/blob/latest) | 2.8.1 | 3.0.0 | 3.0.0 |
| [@vitejs/plugin-react](https://registry.npmjs.org/@vitejs/plugin-react/latest) | 6.1.2 | 6.3.1 | 6.3.1 |
| [cheerio](https://registry.npmjs.org/cheerio/latest) | 1.2.0 | 1.2.0 | 1.2.0 |
| [class-variance-authority](https://registry.npmjs.org/class-variance-authority/latest) | 0.7.1 | 0.7.1 | 0.7.1 |
| [clsx](https://registry.npmjs.org/clsx/latest) | 2.1.1 | 2.1.1 | 2.1.1 |
| [cmdk](https://registry.npmjs.org/cmdk/latest) | 1.1.1 | 1.1.1 | 1.1.1 |
| [cn](https://registry.npmjs.org/cn/latest) | 0.5.2 | 0.5.2 | 0.5.2 |
| [date-fns](https://registry.npmjs.org/date-fns/latest) | 4.4.0 | 4.4.0 | 4.4.0 |
| [drizzle-kit](https://registry.npmjs.org/drizzle-kit/latest) | 0.31.11 | 0.31.11 | 0.31.11 |
| [drizzle-orm](https://registry.npmjs.org/drizzle-orm/latest) | 0.45.4 | 0.45.4 | 0.45.4 |
| [embedded-postgres](https://registry.npmjs.org/embedded-postgres/latest) | 18.4.0-beta.17 | 19.0.0-beta.20 | 19.0.0-beta.20 |
| [eslint](https://registry.npmjs.org/eslint/latest) | 9.39.5 | 10.17.0 | 10.17.0 |
| [framer-motion](https://registry.npmjs.org/framer-motion/latest) | 12.43.0 | 15.0.3 | 15.0.3 |
| [html-to-image](https://registry.npmjs.org/html-to-image/latest) | 1.11.13 | 1.11.13 | 1.11.13 |
| [jspdf](https://registry.npmjs.org/jspdf/latest) | 4.2.1 | 4.2.1 | 4.2.1 |
| [lucide-react](https://registry.npmjs.org/lucide-react/latest) | 1.55.0 | 1.94.0 | 1.94.0 |
| [nitro](https://registry.npmjs.org/nitro/latest) | 3.0.260903-beta | 3.0.261211-rc | 3.0.261211-rc |
| [postgres](https://registry.npmjs.org/postgres/latest) | 3.4.9 | 4.3.0 | 4.3.0 |
| [pusher](https://registry.npmjs.org/pusher/latest) | 5.3.4 | 5.3.4 | 5.3.4 |
| [pusher-js](https://registry.npmjs.org/pusher-js/latest) | 8.6.0 | 8.6.0 | 8.6.0 |
| [radix-ui](https://registry.npmjs.org/radix-ui/latest) | 1.8.1 | 1.9.1 | 1.9.1 |
| [react](https://registry.npmjs.org/react/latest) | 19.3.0 | 19.3.1 | 19.3.1 |
| [react-dom](https://registry.npmjs.org/react-dom/latest) | 19.3.0 | 19.3.1 | 19.3.1 |
| [recharts](https://registry.npmjs.org/recharts/latest) | 3.10.1 | 3.11.3 | 3.11.3 |
| [shadcn](https://registry.npmjs.org/shadcn/latest) | 4.23.0 | 4.24.1 | 4.24.1 |
| [sonner](https://registry.npmjs.org/sonner/latest) | 2.0.8 | 2.0.8 | 2.0.8 |
| [tailwind-merge](https://registry.npmjs.org/tailwind-merge/latest) | 3.7.0 | 3.7.3 | 3.7.3 |
| [tailwindcss](https://registry.npmjs.org/tailwindcss/latest) | 4.3.3 | 4.3.5 | 4.3.5 |
| [tesseract.js](https://registry.npmjs.org/tesseract.js/latest) | 7.0.0 | 7.0.0 | 7.0.0 |
| [tsx](https://registry.npmjs.org/tsx/latest) | — | 4.23.16 | 4.23.16 |
| [tw-animate-css](https://registry.npmjs.org/tw-animate-css/latest) | 1.4.0 | 1.5.0 | 1.5.0 |
| [typescript](https://registry.npmjs.org/typescript/latest) | 5.9.3 | 7.1.2 | 7.1.2 |
| [vite](https://registry.npmjs.org/vite/latest) | 8.3.4 | 8.4.4 | 8.4.4 |

## desktop/src-tauri/Cargo.lock

| Package | Previous | Selected | Registry |
|---|---|---|---|
| [base64](https://crates.io/crates/base64) | 0.22.1 | 0.23.1 | 0.23.1 |
| [chrono](https://crates.io/crates/chrono) | 0.4.45 | 0.4.46 | 0.4.46 |
| [futures-util](https://crates.io/crates/futures-util) | 0.3.34 | 0.3.34 | 0.3.34 |
| [hkdf](https://crates.io/crates/hkdf) | 0.12.4 | 0.13.0 | 0.13.0 |
| [keyring](https://crates.io/crates/keyring) | 3.6.3 | 4.2.0 | 4.2.0 |
| [pbkdf2](https://crates.io/crates/pbkdf2) | 0.12.2 | 0.13.0 | 0.13.0 |
| [reqwest](https://crates.io/crates/reqwest) | 0.12.28 | 0.13.5 | 0.13.5 |
| [rustls](https://crates.io/crates/rustls) | 0.23.45 | 0.23.49 | 0.23.49 |
| [semver](https://crates.io/crates/semver) | 1.0.28 | 1.0.28 | 1.0.28 |
| [serde](https://crates.io/crates/serde) | 1.0.229 | 1.0.230 | 1.0.230 |
| [serde_json](https://crates.io/crates/serde_json) | 1.0.154 | 1.0.157 | 1.0.157 |
| [sha2](https://crates.io/crates/sha2) | 0.10.9 | 0.11.3 | 0.11.3 |
| [tauri](https://crates.io/crates/tauri) | 2.12.3 | 2.13.1 | 2.13.1 |
| [tauri-build](https://crates.io/crates/tauri-build) | 2.7.2 | 2.8.1 | 2.8.1 |
| [tauri-plugin-autostart](https://crates.io/crates/tauri-plugin-autostart) | 2.7.0 | 2.7.0 | 2.7.0 |
| [tauri-plugin-global-shortcut](https://crates.io/crates/tauri-plugin-global-shortcut) | 2.4.1 | 2.4.1 | 2.4.1 |
| [tauri-plugin-notification](https://crates.io/crates/tauri-plugin-notification) | 2.6.0 | 2.8.1 | 2.8.1 |
| [tauri-plugin-single-instance](https://crates.io/crates/tauri-plugin-single-instance) | 2.5.3 | 2.5.5 | 2.5.5 |
| [tauri-plugin-updater](https://crates.io/crates/tauri-plugin-updater) | 2.13.3 | 2.14.1 | 2.14.1 |
| [tokio](https://crates.io/crates/tokio) | 1.53.2 | 1.54.2 | 1.54.2 |
| [tokio-tungstenite](https://crates.io/crates/tokio-tungstenite) | 0.28.0 | 0.30.0 | 0.30.0 |
| [url](https://crates.io/crates/url) | 2.5.8 | 2.5.9 | 2.5.9 |
| [uuid](https://crates.io/crates/uuid) | 1.28.0 | 1.29.3 | 1.29.3 |
| [windows-sys](https://crates.io/crates/windows-sys) | 0.61.2 | 0.101.0 | 0.101.0 |
| [zeroize](https://crates.io/crates/zeroize) | 1.9.0 | 1.9.2 | 1.9.2 |

## security-v2/rust/Cargo.lock

| Package | Previous | Selected | Registry |
|---|---|---|---|
| [argon2](https://crates.io/crates/argon2) | 0.5.3 | 0.5.3 | 0.6.0 |
| [base64](https://crates.io/crates/base64) | 0.22.1 | 0.23.1 | 0.23.1 |
| [jni](https://crates.io/crates/jni) | 0.21.1 | 0.22.5 | 0.22.5 |
| [opaque-ke](https://crates.io/crates/opaque-ke) | 4.0.1 | 4.0.1 | 4.0.1 |
| [rand_core](https://crates.io/crates/rand_core) | 0.6.4 | 0.6.4 | 0.10.1 |
| [sha2](https://crates.io/crates/sha2) | 0.10.9 | 0.10.9 | 0.11.3 |
| [zeroize](https://crates.io/crates/zeroize) | 1.9.0 | 1.9.2 | 1.9.2 |

## Android and JVM

| Package | Previous | Selected | Registry |
|---|---|---|---|
| [Foojay resolver](https://plugins.gradle.org/plugin/org.gradle.toolchains.foojay-resolver-convention) | 0.10.0 | 1.0.0 | 1.0.0 |
| [Gradle](https://services.gradle.org/versions/current) | 8.13 | 9.9.4 | 9.9.4 |
| [androidx.activity:activity-compose](https://dl.google.com/dl/android/maven2/androidx/activity/activity-compose/maven-metadata.xml) | 1.9.3 | 1.13.1 | 1.13.1 |
| [androidx.activity:activity-ktx](https://dl.google.com/dl/android/maven2/androidx/activity/activity-ktx/maven-metadata.xml) | 1.9.3 | 1.13.1 | 1.13.1 |
| [androidx.compose:compose-bom](https://dl.google.com/dl/android/maven2/androidx/compose/compose-bom/maven-metadata.xml) | 2024.12.01 | 2026.12.00 | 2026.12.00 |
| [androidx.core:core-ktx](https://dl.google.com/dl/android/maven2/androidx/core/core-ktx/maven-metadata.xml) | 1.15.0 | 1.20.0 | 1.20.0 |
| [androidx.credentials:credentials](https://dl.google.com/dl/android/maven2/androidx/credentials/credentials/maven-metadata.xml) | 1.6.0 | 1.6.0 | 1.6.0 |
| [androidx.credentials:credentials-play-services-auth](https://dl.google.com/dl/android/maven2/androidx/credentials/credentials-play-services-auth/maven-metadata.xml) | 1.6.0 | 1.6.0 | 1.6.0 |
| [androidx.lifecycle:lifecycle-runtime-compose](https://dl.google.com/dl/android/maven2/androidx/lifecycle/lifecycle-runtime-compose/maven-metadata.xml) | 2.8.7 | 2.11.1 | 2.11.1 |
| [androidx.lifecycle:lifecycle-runtime-ktx](https://dl.google.com/dl/android/maven2/androidx/lifecycle/lifecycle-runtime-ktx/maven-metadata.xml) | 2.8.7 | 2.11.1 | 2.11.1 |
| [androidx.lifecycle:lifecycle-service](https://dl.google.com/dl/android/maven2/androidx/lifecycle/lifecycle-service/maven-metadata.xml) | 2.8.7 | 2.11.1 | 2.11.1 |
| [androidx.lifecycle:lifecycle-viewmodel-compose](https://dl.google.com/dl/android/maven2/androidx/lifecycle/lifecycle-viewmodel-compose/maven-metadata.xml) | 2.8.7 | 2.11.1 | 2.11.1 |
| [androidx.navigation:navigation-compose](https://dl.google.com/dl/android/maven2/androidx/navigation/navigation-compose/maven-metadata.xml) | 2.8.5 | 2.10.2 | 2.10.2 |
| [androidx.security:security-crypto](https://dl.google.com/dl/android/maven2/androidx/security/security-crypto/maven-metadata.xml) | 1.1.0-alpha06 | 1.1.0 | 1.1.0 |
| [androidx.work:work-runtime-ktx](https://dl.google.com/dl/android/maven2/androidx/work/work-runtime-ktx/maven-metadata.xml) | 2.10.0 | 2.12.0 | 2.12.0 |
| [com.android.tools.build:gradle](https://dl.google.com/dl/android/maven2/com/android/tools/build/gradle/maven-metadata.xml) | 8.13.2 | 9.5.3 | 9.5.3 |
| [com.google.android.libraries.identity.googleid:googleid](https://dl.google.com/dl/android/maven2/com/google/android/libraries/identity/googleid/googleid/maven-metadata.xml) | 1.2.1 | 1.2.1 | 1.2.1 |
| [com.google.android.play:app-update](https://dl.google.com/dl/android/maven2/com/google/android/play/app-update/maven-metadata.xml) | 2.1.0 | 2.1.0 | 2.1.0 |
| [com.pusher:pusher-java-client](https://repo.maven.apache.org/maven2/com/pusher/pusher-java-client/maven-metadata.xml) | 2.4.4 | 2.4.5 | 2.4.5 |
| [com.squareup.okhttp3:mockwebserver](https://repo.maven.apache.org/maven2/com/squareup/okhttp3/mockwebserver/maven-metadata.xml) | 4.12.0 | 5.5.1 | 5.5.1 |
| [com.squareup.okhttp3:okhttp](https://repo.maven.apache.org/maven2/com/squareup/okhttp3/okhttp/maven-metadata.xml) | 4.12.0 | 5.5.1 | 5.5.1 |
| [junit:junit](https://repo.maven.apache.org/maven2/junit/junit/maven-metadata.xml) | 4.13.2 | 4.13.2 | 4.13.2 |
| [org.bouncycastle:bcprov-jdk18on](https://repo.maven.apache.org/maven2/org/bouncycastle/bcprov-jdk18on/maven-metadata.xml) | 1.85 | 1.87 | 1.87 |
| [org.jetbrains.kotlin:kotlin-gradle-plugin](https://repo.maven.apache.org/maven2/org/jetbrains/kotlin/kotlin-gradle-plugin/maven-metadata.xml) | 2.0.21 / 2.3.20 | 2.5.0 | 2.5.0 |
| [org.jetbrains.kotlinx:kotlinx-coroutines-android](https://repo.maven.apache.org/maven2/org/jetbrains/kotlinx/kotlinx-coroutines-android/maven-metadata.xml) | 1.9.0 | 1.11.0 | 1.11.0 |
| [org.jetbrains.kotlinx:kotlinx-coroutines-test](https://repo.maven.apache.org/maven2/org/jetbrains/kotlinx/kotlinx-coroutines-test/maven-metadata.xml) | 1.9.0 | 1.11.0 | 1.11.0 |
| [org.jetbrains.kotlinx:kotlinx-serialization-json](https://repo.maven.apache.org/maven2/org/jetbrains/kotlinx/kotlinx-serialization-json/maven-metadata.xml) | 1.7.3 | 1.13.0 | 1.13.0 |
