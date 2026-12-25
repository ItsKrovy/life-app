# Багцын хамаарлын шалгалт · 2026-12-24

Шинэчлэлийн өмнөх `312ec0a` commit болон локал өөрчлөлтийг харьцуулав. Тоо нь тухайн өдрийн мэдээллийн сангаар илэрсэн хамаарлын асуудлыг илэрхийлнэ. Бодит хэрэглээнд өртөх эсэхийг тусад нь үнэлнэ.

| Хамрах хүрээ | Шалгалт | Өмнө | Дараа |
| --- | --- | ---: | ---: |
| Web | `npm audit` | 21 | 0 |
| Web V2, Tauri CLI, WPF түгээлтийн скриптүүд, Storage Coordinator, Security V2 | Төсөл бүрийн `npm audit` | 0 | 0 |
| Windows WPF | NuGet, дам хамаарлын хамт | 0 | 0 |
| Tauri | `cargo audit`, бүх платформын `Cargo.lock` | 14 | 2 |
| Security V2, нэвтрэлтийн Rust сан | `cargo audit` | 2 | 2 |
| Android Direct ба Play | OSV, Maven-ийн 171 ялгаатай runtime хамаарал | Шалгаагүй | 0 |

Web-ийн анхны тайланд ноцтой түвшний 1, өндөр түвшний 9, дунд түвшний 11 асуудал бүртгэгдсэн. Vite 8.4.6 руу шилжүүлж, ханшийн хүснэгтийг `htmlparser2` 12 ашиглан шууд уншдаг болгосон. `drizzle-kit`-ийн хуучин loader-д `esbuild`-ийн хувилбарыг тусгайлан заасан. Loader шинэчлэгдэхэд уг тохиргоо шаардлагатай хэвээр эсэхийг дахин шалгана.

Tauri-ийн `cookie`, `rustls`, `rustls-webpki`, `serde_json`, `url`, `webpki-root-certs`, `webpki-roots` багцыг шинэчилснээр 12 асуудал арилсан. Rust-ийн хоёр тайланд [ижил хоёр асуудал](../security-v2/README.md#туршилтын-орчин) үлдсэн. Windows WPF, Android, Tauri гурвын ашигладаг `opaque-ke` 4.0.1 сангийн дам хамаарлыг засах тогтвортой хувилбар шалгалтын өдөр гараагүй байв. Урьдчилсан хувилбар болон өөр эх сурвалжийн хэрэгжүүлэлт рүү шилжүүлээгүй.

2026-12-24-ний Tauri-ийн тайланд дээрх тооноос гадна зургаан анхааруулга байсан. Windows x64-ийн хамааралд буй [chrono](https://rustsec.org/advisories/RUSTSEC-2026-0543.html) сангийн хөгжүүлэлт зогссон тул огноо, цагийн бүс, хуваарийн тооцоог хамтад нь шалгаж байж орлуулах шаардлагатай. Үлдсэн `glib`, `proc-macro-error`, `zbus_names`, `zvariant`, `zvariant_derive` нь `cargo tree --target x86_64-pc-windows-msvc` шалгалтаар Windows хувилбарын хамааралд ороогүй.

2026-12-25-нд [Tauri 2.13.1-д шилжүүлж, Rust-ийн доод хувилбарыг 1.92 болгосон](../desktop/README.md#хөгжүүлэлт-болон-тест). Ингэснээр `glib` 0.18.5-аас 0.22.11 болж шинэчлэгдэж, `proc-macro-error` хамаарлаас хасагдсан. `cargo audit`-аар дахин шалгахад эдгээр хоёр анхааруулга арилж, дөрвөн анхааруулга болон дээр дурдсан нэвтрэлтийн сангийн хоёр асуудал үлдсэн.

## Шинэчлэлийн хүрээ ба баталгаажуулалт

Web-д Node.js 22.22.0 буюу түүнээс шинэ хувилбар шаардлагатай. Локал шалгалтад Node.js 24 ашиглав. TypeScript 5, `postgres` 3, `embedded-postgres` 18, `@vercel/blob` 2, Vitest 4, `framer-motion` 12, `html-to-image` 1-ийн дараагийн үндсэн хувилбарт шилжих ажлыг тусад нь үлдээв. Android-д SDK 36, Android Gradle Plugin 8.13.2, Tauri-д Rust 1.90-тэй нийцэх хувилбаруудыг сонгов.

Web-д `drizzle-kit`-ээр дамжин суудаг `@esbuild-kit/esm-loader`, `@esbuild-kit/core-utils` багцуудын хөгжүүлэлт зогссон тухай npm анхааруулга гарсан. Android-д `EncryptedSharedPreferences`, `MasterKey` API-г цаашид ашиглахгүй байхыг зөвлөсөн анхааруулга бий. Өмнө хадгалсан мэдээлэлд хандах боломжийг хэвээр үлдээж, төхөөрөмжийн түлхүүр болон өгөгдлийг шилжүүлээгүй.

- Windows .NET 10 SDK ашиглан WPF төслийг Release горимд хөрвүүлж, Windows-ийн бүх fixture болон түгээлтийн скриптийн 16 тестийг амжилттай ажиллуулав.
- Android Direct-ийн 120, Play-ийн 118 нэгж тест тэнцэв. Tauri-ийн Node.js, Rust, Playwright тестүүд болон Windows x64-д зориулсан `cargo xwin check` амжилттай дуусав.
- Web-ийн 541 тест, lint, төрлийн шалгалт болон build амжилттай дуусав. Web V2-ийн төрлийн шалгалт, Chromium тест, Storage Coordinator-ийн 43 тест, төрлийн шалгалт, Wrangler-ийн `--dry-run` амжилттай болов.
- Security V2-ийн тусгаарлалт, нэвтрэлт, issuer, staging, Rust ба WASM-ийн нийцэл, Kotlin-ийн өгөгдөл хөрвүүлэх тестүүд тэнцэв. Android туршилтын төслийн Kotlin кодыг мөн хөрвүүлэв.

Web-ийн Playwright тестүүд бүрэн тэнцээгүй. Зөвхөн loopback сүлжээтэй тусгаарласан орчинд 99 тестийг долоон worker, 8.5 секундийн `actionTimeout` тохиргоотой ажиллуулахад өмнөх хувилбарт 49, шинэчилсэн хувилбарт 50 тест тэнцсэн. TanStack Start-ийн тестийн хариу, Nitro-ийн Origin шалгалт, хадгаламжийн хүүгийн талбарын загварыг засаж, зарим тестийг ердийн хугацааны тохиргоогоор дахин шалгав. Шинэчилсэн хувилбарын бүх оролдлогыг нэгтгэхэд 70 тест дор хаяж нэг удаа тэнцсэн. Үлдсэн 29 тест өмнөх хувилбарт ч амжилтгүй болсон. Хоёр хувилбарт алдааны шалтгаан ижил эсэхийг бүх тохиолдолд тогтоогоогүй.

Тэнцээгүй тестүүдээс 13 нь `gaming-ui`, 5 нь `fasting-ui`, 3 нь `salary-ui`, 3 нь `heater-builder-ui` болон `heater-ui`-д хамаарна. Мөн `bet-pause-ui`, `finance-reports-ui`, `notes-ui`, `refund-ui`, `wishlist-priority-ui` файл тус бүрд нэг тест үлдсэн. Үүнд давхардсан холбоос, олдоогүй элемент, өөр төхөөрөмжийн өөрчлөлтийг хүлээх хугацаа хэтэрсэн тохиолдлууд багтана.

Эдгээр нь локал шалгалтын үр дүн юм. Шинэ хувилбар нийтлээгүй, production орчинд өөрчлөлт хийгээгүй.

## Дахин шалгах

Репозиторийн үндсэн хавтсаас npm болон Rust-ийн тайланг дараах байдлаар гаргана. Rust-д `cargo-audit` суулгасан байна.

```bash
for project in desktop-v2/release desktop web web-v2 storage-coordinator security-v2
do
  npm --prefix "$project" audit
done
cargo audit --file desktop/src-tauri/Cargo.lock
cargo audit --file security-v2/rust/Cargo.lock
```

Windows дээр .NET 10 SDK ашиглан `dotnet list desktop-v2/desktop-v2.slnx package --vulnerable --include-transitive` командыг ажиллуулна. Android-ийн хувьд `mobile` хавтсаас `./gradlew :app:dependencies --configuration directReleaseRuntimeClasspath` болон `./gradlew :app:dependencies --configuration playReleaseRuntimeClasspath` командаар сонгогдсон Maven багц, хувилбарыг гаргаж [OSV](https://osv.dev/)-д шалгана. Энэ шалгалтад Gradle plugin, Android SDK болон үйлдлийн системийн сангууд ороогүй.
