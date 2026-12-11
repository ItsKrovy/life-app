# Android-ийн миний хувийн орон зай

My Personal Space хабарын Kotlin үйлчлүүлэгч (хардалт + нийлмэл хэмнэлт). Энэ нь вэб гарчигтай ижил тоонуудыг шууд харуулдаг.

Android нь гар утасны нууцаар баталгааждаг. Шуурхай командаар мэдэгдлээс зарлага болон цахилгааны тоолуурын заалт бүртгэж болно. Банк-SMS реле нь **санамсар ёсоор зогсоогдсон**; `SMS_SECRET`-г хавсаргаж, анхны эхлүүлэх тохируулалтыг дуусгахад л апп банк SMS-г `POST /api` руу шилжүүлнэ ("Банк SMS реле"-г үзнэ үү).

[Шуурхай команд, Life Inbox ба Android шалгалтын заавар](../docs/quick-commands-and-life-inbox.md)

## Таны авах зүйл

- Эхний эхлүүлэх тохируулга: та `MOBILE_SECRET`-г нэг удаа хавсаргана. Энэ нь **EncryptedSharedPreferences** (`AES256_GCM`) дээр хадгалагдаж, `x-mobile-secret` болгон илгээгдэнэ.
- Сервераас шинэчлэх үед хадгалан үлдээсэн зурагнаас нээх/ дахин эхлүүлэх. Мөн анхны тохируулга, тодорхой шинэчлэл, баримт бичгийн өөрчлөлт, Pusher захиалгат/ дахин холболт дээр аваарай.
- Header `x-timezone` нь төхөөрөмжийн IANA бүс тул "өнөөдөр" нь орон нутгийн 00:00 цагт (вебтэй адил) эргэлддэг. Сервер нь `Asia/Ulaanbaatar` гэж хэвийн болно.
- **Pusher** зардлын ашигтай ачаа нь орон нутгийн мэдэгдлийн мэдээллийг шинэчлэнэ. Бүрэлтийн өөрчлөлтүүд нь snapshot шинэчлэлийг гацдаг; ачаалалтай үнэлгээ / хяналтын жагсаалт зөвхөн нөлөөлсөн үед шинэчлэгддэг. Амжилттай захиалгат / дахин холболт нь алдаатай өөрчлөлтийг нөхдөг. Холбоггүй санал асуулгын буцалтгүй байдал байхгүй.
- баримт бичгийн үйл явдлууд, нээх/ дахин эхлүүлэх, дахин холбох, гарын авлага хийх хооронд хадгаламжийн синхронижуулалт зогсонги байдалд үлддэг. Галгарсан зардлын үйл явдлууд нь өдөр тутмын зардлын шинэ үнэ цэнийг орлож чадахгүй.
- Хуучин үе шаттай / дөрөвний цагийн WorkManager ажил шинэчлэл дээр цуцлагдана. Цаашид сонсох нь Pusher-ийг фондоо хадгалдаг; зогсоогдсон үйлчлүүлэгчид дахин эхлэх үедээ тохирдог.
- Халаалтны байдал болон мэдэгдлийн уналтын тоолт нь төхөөрөмжийн цаг болон хадгалагдсан хуваарийг ашигладаг; тэдний орон нутгийн таймерүүд нь мэдээллийн сангийн хүсэлт гаргадаггүй.
- Цаашид сонсохыг идэвхжүүлэхдээ шинэ зардал нь одоо байгаа амьд нийт мэдээллийн мэдээллийг чимээгүйгээр шинэчлэнэ. Аппликейшн харагдаж байх үед аппликейшн доторх зардал баннер 3 секундын дараа алга болно; шинэ зардал нь тусдаа систем мэдээллүүдийг үүсгэхгүй.
- Аппликейшн фондоо байгаа үед Pusher сокет ажиллаж байхын тулд сонголттой урьдчилсан үйлчилгээ.
- Дэлгэцүүд: Нүүр хуудас, зарцуулалт (шинэ зураг / төлөвлөгөө / ойлголт), Үйл ажиллагаа (жицсэн зардал ** болон ** байнгын үйлдлийн тэмдэглэл), хэмнэлт, хэрэглэгдэхүүн (Корей хэл / Өндөр хооллолт / Кино) болон Тохиргоо гэсэн товчлуудыг дарна. Үйлчилгээ нь таны хамгийн сүүлд нээсэн хэрэгслийг санаж үлддэг; гэрийн товчлуудыг болон мэдэгдэлүүд нь нийцсэн Үйлчилгээний товчлуудыг нээдэг.
- Web хабтай нийцсэн гүн тэнгисийн + саарал UI; ногоон өнгө нь эерэг санхүүгийн байдалд зориулагдсан. Сумдыг `NumberFormat`-ээр `₮1,660,000` болгон форматлуулдаг.
- Хөдөлгөөн эхлүүлэгч, нэвтрэх, ачаалах, тохируулалтууд нь вэб фавиконы зургийг ашигладаг. Мэдээлэлүүд нь зөвхөн Android-ийн ганц өнгөт статусын дүрсийг ашигладаг тул тэдний агуулга нийцсэн хэвээр байна.

Android апп өөрчлөгдөх бүрд APK-г шинээр бүтээнэ. Өмнөх хувилбарыг шинэчлэхдээ ижил түлхүүрээр гарын үсэг зурсан **release** APK ашиглана.

## APK (Play Protect) хувилбарыг гарын үсэг зураарай

Нэг удаа түлхэц хадгалах нөөцийг бий болгож, суулгах/хэвчлүүлэлт бүрт дахин ашигла. Үүнийг алдахад одоо байгаа суулгах нөөцийг шинэчилж чадахгүй гэсэн үг юм.

```bash
cd mobile
cp keystore.properties.example keystore.properties
# edit storePassword and keyPassword in keystore.properties, then:
keytool -genkeypair -v \
  -keystore release.keystore \
  -storetype PKCS12 \
  -keyalg RSA \
  -keysize 4096 \
  -validity 10000 \
  -alias life \
  -dname "CN=Life, O=Personal, C=MN"
```

`keystore.properties` болон `release.keystore` нь gitignored байна. Энэ репо биш хаа нэгтээ хоёулаа буцааж аваарай.

```bash
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
export ANDROID_HOME=/home/adiya/Android/Sdk
./gradlew :app:assembleDirectRelease
```

APK: `app/build/outputs/apk/direct/release/app-direct-release.apk`

Эхлээд debug build (`life.android` нь Android Debug cert-ээр гарын үсэг зурсан)-ийг устгаарай. Android нь гарын үсэг зурах янз бүрийн түлхүүрээр шинэчлэгдэхгүй.

## Android Студиод нээлттэй

1. Энэ хавтасыг нээх (`mobile`).
2. Gradle-ийг синхронжуулна (JDK 21, Android SDK 36).
3. `app` конфигурацийг төхөөрөмж эсвэл эмулятор дээр ажиллуулаарай.

Эсвэл командны шугамаас:

```bash
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
export ANDROID_HOME=/home/adiya/Android/Sdk
./gradlew :app:assembleDirectRelease
./gradlew :app:testDirectDebugUnitTest
```

`direct` release нь R2 -оос APK татаж шинэчилнэ. Google Play-д зориулсан `play` хувилбар Play Store-оор шинэчлэгдэнэ.

## Google Play-ийн ачаалал

Play Console-ийн **App integrity → Upload key certificate** хэсгийн SHA-256-тай таарах одоо байгаа түлхүүрийг ашиглана. `keystore.properties.example`-ийн адил дөрвөн талбартай `mobile/play-keystore.properties` файл үүсгэнэ. `versionCode` нь Play Console-д өмнө нь байршуулсан бүх хувилбар болон суулгасан APK-ийн кодоос өндөр байна.

```bash
cd mobile
./gradlew :app:bundlePlayRelease -PversionCode="$VERSION_CODE" -PversionName="$VERSION_NAME"
jarsigner -verify app/build/outputs/bundle/playRelease/app-play-release.aab
keytool -printcert -jarfile app/build/outputs/bundle/playRelease/app-play-release.aab
```

Баунд: `app/build/outputs/bundle/playRelease/app-play-release.aab`

Багцын SHA-256 сертификатын мөрийг Play Console-ийн upload certificate-тэй тулгаад AAB-г гараар байршуулна. SMS-ээр зардал бүртгэхэд ашигладаг `READ_SMS`, `RECEIVE_SMS` зөвшөөрлийг Play Console-д мэдүүлнэ.

## GitHub утасны шинэчлэлтүүд

`Release Life for Android` нь `mobile/**` эсвэл ажлын урсгалын файл өөрчлөгдөж `master` салбарт ороход автоматаар ажиллана. **Actions → Release Life for Android → Run workflow** хэсгээс гараар ажиллуулж, хүсвэл өмнөхөөс өндөр хувилбар (жишээ нь `2.1.0`) оруулж болно.

Ажлын урсгал одоогийн Android түлхүүрээр `life.android` APK-д гарын үсэг зурж, Windows-той ижил `software-releases` R2 bucket-ийн `android/` замд байршуулна. APK нийтэд татагдаж, SHA-256 таарч байгааг шалгасны дараа [шинэчлэлийн бүртгэл](https://download.glpzghoo.space/android/latest.json)-ийг шинэчилж, `android-v…` Git tag үүсгэнэ. Дараа нь одоо байгаа Vercel webhook `android-updates` сувагт `android-update-available` мэдэгдэл дамжуулна.

After a completed Google Play Internal Testing release is verified, the webhook sends `android-play-update-available` on the same channel. The Play build asks Google Play for the update on that signal, on reconnect, and when Life opens. Google Play prompts for approval while Life is open. Once the download finishes, Life requests installation automatically. Google Play restarts Life if it is open and installs silently if it is in the background.

See the [R2 release storage guide](../docs/r2-release-storage.md) for APK retention, dry runs, and storage limits.

### Firebase-ээс шилжих

1. Эхний R2 хувилбар нийтлэгдсэний дараа **Actions** доторх амжилттай ажилласан release-ийн **Summary** хэсгээс APK-г утсандаа татаж суулгана. Одоогийн Firebase аппыг устгах шаардлагагүй. Ижил түлхүүртэй APK өмнөх суулгацыг өгөгдөлтэй нь шинэчилнэ.
2. Life-ийг нээгээд **Тохиргоо → Тухай → Суулгах зөвшөөрөл өгөх** товчоор тухайн утсанд Life-д апп суулгах зөвшөөрлийг нэг удаа олгоно.
3. Life холбогдсон үедээ шинэ хувилбарын дохиог шууд хүлээн авна. Нээх, буцаж орох эсвэл Pusher дахин холбогдох үед алдсан хувилбарыг шалгана. Android 12 ба түүнээс дээш хувилбарт Life аппыг ашиглаж дуусмагц автоматаар суулгахыг хүснэ. Android зөвшөөрөл асуувал **Тохиргоо → Тухай → Суулгах** товчийг ашиглана.

### GitHub Actions configuration

The release workflow uses the existing `ANDROID_KEYSTORE_BASE64`, `ANDROID_STORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` secrets to sign the direct APK. R2 uses `CLOUDFLARE_ACCOUNT_ID`, `DESKTOP_R2_ACCESS_KEY_ID` and `DESKTOP_R2_SECRET_ACCESS_KEY`. `RELEASE_WEBHOOK_SECRET` must match the existing Vercel webhook secret. Leave the existing R2 storage settings and desktop release public key in place. `ANDROID_RELEASE_TAG_SSH_KEY` holds the private half of the repository's dedicated write deploy key. Only the reservation and release-tag jobs use it. It lets queued runs tag the original commits after other workflow changes land.

Set these repository **Actions variables** for Google Play:

| Variable                                  | Value                                                                                                           |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `ANDROID_PLAY_WORKLOAD_IDENTITY_PROVIDER` | `projects/901930088876/locations/global/workloadIdentityPools/life-github/providers/github`                     |
| `ANDROID_PLAY_SERVICE_ACCOUNT`            | `life-play-publisher@my-personal-app-5eb8d.iam.gserviceaccount.com`                                             |
| `ANDROID_PLAY_PUBLISH_INTERNAL`           | `true`                                                                                                          |
| `ANDROID_PLAY_USE_DIRECT_SIGNING`         | `true` for the existing shared key                                                                              |
| `ANDROID_PLAY_UPLOAD_CERT_SHA256`         | SHA-256 of the verified Play **upload** certificate                                                             |
| `ANDROID_PLAY_LAST_VERSION_CODE`          | Optional known Play code floor. The migration floor is 17003 and Actions reads Play inventory on every release. |

A separate Play upload key uses `ANDROID_PLAY_KEYSTORE_BASE64`, `ANDROID_PLAY_STORE_PASSWORD`, `ANDROID_PLAY_KEY_ALIAS` and `ANDROID_PLAY_KEY_PASSWORD` secrets with `ANDROID_PLAY_USE_DIRECT_SIGNING=false`. The existing Play **app signing** key stays in Google Play. Workload Identity Federation issues short-lived credentials for the Life Android workflow on `master`. No Google service account JSON secret is needed. The service account needs app-scoped **Release apps to testing tracks** permission in Play Console.

### Android release recovery

Each workflow run reserves a version with an annotated `android-reservation-v…` tag before building. The release tag `android-v…` is created after at least one channel publishes. Pushes to `master` are queued with other R2 release jobs. Check the workflow summary for the separate R2, Pusher and Play outcomes.

When both channels publish, Actions compares the Direct signer with the signing certificates Google Play reports for its generated APKs. When Google provides a matching universal APK, Actions verifies its effective signature for Android API 36 and keeps the APK for seven days for in-place upgrade testing.

Use **Re-run failed jobs** on the original run to retry a failed publication. The jobs use the original signed artifacts during their 30-day retention period. R2 and Play refuse to replace a newer release with an older one. If Play requires a permissions declaration or another review, complete that step in Play Console before retrying. A newer release can supersede a failed one after the blocker is resolved.

## Анхны нээлт

Серверийн URL болон `MOBILE_SECRET`-ээ оруулж, холболтыг шалгана. Дараа нь банкны SMS, мэдэгдэл, шуурхай команд, компьютерийн холболтыг тохируулна. Сонголтыг алгасаж, Тохиргооноос дараа нь өөрчилж болно. Хуучин хэрэглэгч **Тохиргоо → Тохиргоог дахин үзэх** товчоор шалгана. Алсын унтраалтыг компьютер бүрийн Life тохиргоонд зөвшөөрнө.

### Samsung verification checklist

- Use a spare device, emulator, or separate test profile for first-run coverage. Open Life with a wrong secret and verify the connection error. Connect to a test backend, leave the wizard mid-step, relaunch, skip optional sections and finish. Reopen setup from Settings.
- Enable SMS relay and balance refresh separately. Deny RECEIVE_SMS or READ_SMS, confirm the corresponding status, then grant it in Android settings. Revoke one permission while Life is in the background and confirm the dashboard and Settings reflect the change on return.
- Verify the SMS credential check creates no transaction. Test a supported bank receipt and an allowlisted electricity reply on a test backend. An OTP from an allowlisted sender should never be forwarded. Confirm the last accepted submission and independent READ_SMS status in diagnostics.
- On Android 13+, choose the dashboard, bill reminders and Life Inbox, then allow notifications. Revoke the app permission and disable an individual channel to verify both recovery paths. Leave exact alarms disabled and confirm bill reminders report inexact timing.
- Enable Quick Commands and expand the dashboard notification. Check the server command catalog, lock the device and confirm Android requires unlock to submit. Use `99` to test without changing financial records.
- In desktop setup check an unregistered or disabled PC, then explicitly enable remote shutdown on a test PC from desktop Settings. Refresh the device list and confirm the recorded setting. Leave actual shutdown untested during onboarding.
- On the existing Samsung installation, record the version and a few device-local preferences from Settings. As an enrolled tester, use Play Store **Update** in place. Verify Life opens without first-run setup, preferences remain, and diagnostics show the new code and Play distribution. Make a second Android change on the release branch and confirm the subsequent completed Internal Testing release appears in the Play Store.
- Try an optional flexible update on a Play-installed build. Decline it, reopen Life and confirm no repeat prompt. Open Settings to download it and complete installation when ready. On a Direct build, confirm the verified R2 updater and APK-install controls remain available.

## API гэрээ

- Орон нутгийн: `http://localhost:3000` (эмулятор: `http://10.0.2.2:3000`)
- Үйлдвэрлэл: `https://glpzghoo.vercel.app`
- Унших зам нь **`GET /api/kotlin`**. Банкны SMS хүлээн авдаг `POST /api` замд `x-sms-secret` шаардлагатай.

| Байдал                         | Төлөв | Бие                                     |
| ------------------------------ | ----- | --------------------------------------- |
| алга болсон / буруу нууц       | `401` | `{"error":"unauthorized"}`              |
| `MOBILE_SECRET` томилогдсонгүй | `503` | `{"error":"MOBILE_SECRET not set"}`     |
| `DATABASE_URL` томилогдсонгүй  | `503` | `{"error":"Database not configured"}`   |
| Серверийн бүтэлгүйтэл          | `500` | `{"error":"..."}`                       |
| OK                             | `200` | `version: 1` бүхий JSON өгөгдлийн агшин |

Санах нь цаг хугацаа-аюулгүй бөгөөд урттай холбоотой. `Cache-Control: private, no-store`. Тусгай HTTP нь CORS байхгүй. Куки нэмэхгүй.

Snapshot конвенц: camelCase, `ignoreUnknownKeys = true`, тооллын өдрүүд `yyyy-MM-dd`, цаг тэмдэг ISO-8601, мөнгө JSON дугаар болгон. `expenses`-ээс дахин тооцоолхоос өмнө урьдчилан тооцоолсон талбайг (`todayTotal`, `survival.dailySurvival`, `canSpend`, `foresee`, ...) илүүд үздэг.

Pusher түлхүүр нь олон нийтийн. Канал нь олон нийтийн `spend` (`private-spend` биш). Үйл явдал `expense-added`. Зардлаар `id`-ийг давтах. Pusher ашигтай ачаа нь түүхийг сүүлийн 20 зардлаар засах болно.

## Хамрах хүрээнээс гадуур (v1)

Logging expenses, editing loans/wishes, hub cookie login, and recomputing leftover/survival on device. Trust the snapshot. If a screen needs a field, add it to `GET /api/kotlin` in `web/` — do not approximate it here.

The bank-SMS relay is intentionally thin: it forwards the raw SMS to the same `POST /api` MacroDroid uses. All parsing, dedup, and cycle math stay in `web/` (`src/modules/spend/lib/sms.ts`), so the phone never becomes the source of truth.

Үйл ажиллагаа → Арилжаа нь бүрэн зургийн `spend.transactions`-ээс орж ирж буй болон гарч байгаа банкны хүлээн авалтыг харуулах болно. Банкны хүлээн авалт нь SMS түлхүүрээр зарцуулалтын дарааллыг нэгтгэдэг тул дебит нэг удаа гарч ирдэг. Хамтралтын зардлын үйл явдлууд нь баталгаажуулсан баримт шинэчлэгдэх хүртэл хадгалагдсан гүйлгээний жагсаалтыг хадгалдаг; хүлээн авалтын түүх Pusher ашигтай ачаалалд нэмэгдээгддэггүй. Төлбөрийн эргэн харах нь банкны мэдээлсэн өдөр тутмын бүртгэлүүдийг ашигладаг бөгөөд тайван өдөрт үлдэгдэл авч явагдсан ажиглалтын өдрүүдийг харуулдаг. Банкны SMS-ийн хязгаараас доош хэмжээ дараагийн тайланг хүртэл алга байж болно.

## Банк SMS реле

MacroDroid-ийг `POST /api`-ийг өөрөөр нь өөрчилнө - гуравдагч этгээдийн програм байхгүй:

1. Manifest receiver `SmsReceiver` handles `android.provider.Telephony.SMS_RECEIVED` (multi-part messages joined) and hands off to a WorkManager job (expedited on Android 12+). The receiver never waits for an upload or reads encrypted credentials on the UI thread. SMS broadcasts can start the app when it is not running; Android may delay the job, including when expedited quota is exhausted. Pending bodies are stored in the app's private, non-backed-up outbox and removed after completion. Network errors, HTTP 429, and server errors retry up to three times with exponential backoff; the server deduplicates repeat uploads.
2. ** Бүх зүйл** хадгалагдахгүй бол энэ нь юу ч дамжуулахгүй: `RECEIVE_SMS` гүйлтийн цагийн зөвшөөрөл, "Relay банк SMS" шилжилт (санамсар ** зогсоосон**), хадгалагдсан `SMS_SECRET`, дууссан `MOBILE_SECRET` тохируулга, мөн энэ утасны \*\* зөвшөөрөгдсөн илгээгчдийн жагсаалтад байгаа илгээгч. Шинэ суулгахад зөвшөөрөл, шилжилт, итгэмжлэлийн баримтууд тохируулдаггүй тул утасаа юу ч гарч чадахгүй. Үүнтэй нийцээгүй илгээгчдийг бие нь гадаад хайрцагт орохоосоо өмнө хаядаг. Ажилчин нь дахин татаж авахаас өмнө одоогийн жагсаалтыг шалгадаг, үүнд шинэчлэл хийхээс өмнө дараалсан мессежүүд багтдаг.
3. Сервер FNV-1a хэшинг (`smsKey`) ашиглан ижил мессежийг устгадаг тул та шилжүүлэхдээ MacroDroid-ийг нөөц болгон хадгалах нь аюулгүй - хоёр удаа нийтэлж, нэг удаа бүртгүүлнэ.

**Тохиргоо → Банк SMS реле** хэсэгт илгээгчдээ шалгаж, серверийн `SMS_SECRET`-ийг хадгална. Шинэ мессеж дамжуулахын тулд **SMS хүлээн авахыг зөвшөөрөх** товчийг дараад дамжуулалтыг асаана. Вэбээс үлдэгдэл шинэчлэхийн тулд **SMS уншихыг зөвшөөрөх** товчийг ашиглана. Зөвшөөрлийн цонх нээгдэхгүй бол **Аппын зөвшөөрөл нээх** товчоор Android-ийн SMS зөвшөөрлийг шалгана. `SMS_SECRET` нь EncryptedSharedPreferences-д хадгалагддаг.

The sender list defaults to `TDB` when no list has been saved. Existing saved lists survive upgrades: when switching from Golomt, replace the old bank entries with `TDB` and tap **Save senders**. Retain `137004` if you already relay electricity replies. Enter numbers or alphanumeric sender IDs separated by commas, semicolons, or new lines. Matching uses the full sender, ignoring case, spaces, and punctuation; it never uses substring or phone-number suffix matching. An empty list blocks all SMS uploads.

Энэ жагсаалт нь ээлжийн шилжилтийн адил төхөөрөмжийн орон нутгийн зөвшөөрөл юм: энэ нь хуваалцсан баримт бичигт хадгалагдахгүй эсвэл Pusher дээр хэвлэгддэггүй. Вэб болон ширээний компьютерүүд зөвшөөрөгдсөн SMS-ийн хувьд одоо байгаа хэвээр үлдсэн баримтын өөрчлөлтүүд болон бага зардлын үйл явдлуудыг хүлээн авсаар байна. Вэб банкны илгээгчийн тохируулга нь **Сэтгэл шинэчлэх**-д зориулсан сонголт хэвээр байна; энэ нь утасны зөвшөөрөгдсөн жагсаалтыг өргөжүүлж чадахгүй. Оролцооны хайрцаг сонголт болон эцсийн тэнцлийг шинэчлэх илгээлт хоёуланд нь орон нутгийн жагсаалтыг шалгана. Ямар ч тусдаа MacroDroid ээлжинд илгээгчийн өөрийн цэцэг хэрэгтэй хэвээр байна.

TDB-ийн Латин бичигтэй `dansand … orlogo` / `dansnaas -… zarlaga`-ийн хураамжууд нь хуучин Golomt англи хэлний форматтай хамт автомат релей болон **Сайн тэнцлийг шинэчлэх** дэмжлэгтэй байдаг. Хадгаламжийн тасалбар болон гар аргаар ангилахын тулд [TDB банкны шилжилт](../web/docs/tdb-bank-sms.md)-г үзнэ үү.

## Бүлэг

`life.android` · minSdk 26 · зорилтотSdk 35

## Төлбөр болон зарцуулах зөвлөгөө (1.2)

Deploy the matching web API before the Android build, then refresh the app to sync bills created in the web hub. The optional `bills` snapshot contains active recurring schedules, an optional occurrence-bound `coverFromLeftoverDue` marker, and optional `periodStart` / `periodEnd` dates for the service that payment buys. `spend.billAdvice.next` and each marked bill carry the same dates when the bill has a service period. Older APKs ignore them. Coverage and reminders still follow the due date. `spend.billAdvice` contains server-computed coverage for manually marked occurrences and automatically covers active bills due within ten days, including overdue bills. Its optional `rawLeftover`, `markedTotal`, `spendableAfterBills`, `shortfall`, `zeroSpendDays`, and per-bill `marked` fields keep older APK decoding compatible and prevent Android from duplicating financial calculations. Coverage is unknown when the spending balance is unavailable or muted, Spend is not MNT, or a covered foreign bill lacks a current conversion. Raw balance, reminder schedules, and spending history stay unchanged. Notifications distinguish raw leftover from “Spendable after covered bills,” and wish/loan advice uses that remaining discretionary money.

- **Тохиргоо → Төлбөрийн сануулга** нь аппликейшн доторх зардлын баннераас хараат бус, үргэлжлүүлэн сонсох болно. Мэдээлэл зарцуулалт нээгдэнэ. Хэвлэлийн зөвшөөрөл болон **Аларм, сануулга**г өмнөх өдрийн 8:00 цагт, утасны одоогийн цагийн бүсэд яг сануулга өгөхөд зөвшөөрнө. Тодорхой-алармын хандалтгүй бол Android хүргэлтийг хойшлуулж болно.
- AlarmManager-ийн өдөр тутмын сэрэмжлэл нь сарын/жилийн давтагдал болон сарын эцсийн өдрүүдийг багтаасан хамгийн сүүлд синхронжуулсан хуваарьнаас эхлэн ажилладаг. Санал сануулга нь төлбөр болон хугацааны дагуу давтагдалгүй болдог. Хэрэв утас/апп товлосон цагт ашиглагдахгүй байсан бол өглөөний 8 цагаас хойш нэг өдрийн сэрэмжлэл явагддаг. Төлөвсөн, түр зогсоосон, устгасан төлбөрүүд нь синхронжуулсны дараа сануулга өгөхгүй. Өөр төхөөрөмж дээр офлайн засварлахыг дараагийн синхронжуулалт хүртэл мэддэггүй.
- Төхөөрөмж асах, апп шинэчлэгдэх, цаг эсвэл цагийн бүс солигдох, яг цагт сэрүүлэг өгөх эрх олгох үед хуваарийг сэргээнэ.
- Төлбөрийн хэмжээ бол тооцоо; вэб төвд төлсөн төлбөрийг арилгасны дараа тэмдэглэж үзээрэй. Төлбөрийн төлбөрийг бүртгэх нь Spend гүйлгээг автоматаар нэмдэггүй тул банк-SMS-ийн давтагдалтай зардлаас зайлсхийх болно.

Үнэлгээ: `./gradlew :app:testDirectDebugUnitTest :app:assembleDirectRelease`. Тоног төхөөрөмжийн түвшний сэрэмжлүүлгийн хүргэлт нь Android мэдэгдлийн тохиргоо, яг сэрэмжлүүлгийн хандалт, мөн аппликейшнийг хүчээр зогсоохгүй байхаас хамаарна.

Билл карт нь серверийн сүүлийн амжилттай FX шинэчлэлтийн байдлыг ашиглан хөрвүүлсэн хэмжээний дээр нэг хуучирсан валютын ханшийн анхааруулга харуулдаг. Энэхүү хэрэглэгчийн интерфейсийн өөрчлөлтийг хүлээн авахын тулд дахин бүтээн байгуулагдсан APK хувилбарыг суулгана уу.

## Халаагуурын хуваарь

Тодорхойлолт → Веб дээрх цахилгаан халаагчны хуваарь нь Ази/Улаанбаатар дахь өдөр тутмын ААН/ТӨСӨРӨГ-ийг, үүнд шөнөжингийн диапазон, эсвэл давтагдах цикл (ангай 30 минут ААН/ТӨСӨРӨГ 150 минут) багтдаг. Халаагч төхөөрөмжийн хяналт байхгүй. Гар утасны зураг нь `heater`-г багтаасан; засах зардлын үйл явдлууд нь сүүлийн синхронижуулсан хуваарьг хадгалдаг. Цаашдаа сонсох чадвартай бол үргэлжилж буй мэдэгдэл нь 15 секунд тутамд хуваарийнхаа байдлыг орон нутагт шинэчлэх болно. Тодорхойлолын өөрчлөлт Pusher, нээлттэй/ дахин эхлүүлэх эсвэл гарын авлагаар шинэчлэх замаар ирдэг. Android нь унтаж байхдаа шууд холбоог зогсоож болно; дахин нээх нь хадгалагдсан хуваарийг харуулж, хамгийн сүүлийн тохируулалтыг автоматаар авах шаардлагатай. Мэдээлэлт зөвшөөрөл болон шинэчилсан APK.

Цогцолборын дараалл: хадгаламжийн зохицуулагчийг (шинэ `status/data.json` зам), дараа нь вэб API-ийг байршуулах, дараа нь дахин бүтээж буй APK-ийг суулгана. Шинэ байдлын баримт бичиг нөхцөлөөр эхлэнэ; одоо байгаа санхүүгийн баримт бичгүүд нь хэвийн шилжилт хийх шаардлагатай хэвээр байна.

## Солонгос хэлний дүн

Долоо хоногийн оноо, хамгийн их оноо, сонголттой тэмдэглэлийг Солонгос хэлний товчоонд бичнэ. Шалбарын түүхийн бичлэгүүдийг засварлах эсвэл устгах. Оршин буй гар утасны нууцыг ашиглан оноо вэбтэй нийлүүлнэ. Хэрэв өөр төхөөрөмж оноог өөрчилсөн бол дахин туршахаас өмнө сэргээх.

## PC-ийг алсын зайнаас хаах

Life-д Windows-д мэдэгдлийг холбож, компьютерийн нэрээр **Дэсктоп тохиргоо → Алсын PC-ийн хаах**-г илт хэрэглэх. Android-д **Тохиргоо→ Алсын PC-ийн хаах**-г нээж, PC-ийг сонгож, **PC-ийг хаах**-г баталгаажуулна уу. PC нь сэрээд, гарын үсэг зурсан, онлайн байх ёстой бөгөөд тасалбарт Life ажиллуулж байх ёстой. Гар утасны өгөгдөл нь одоо байгаа бэкендээр дамжуулан ажилладаг. Ашигласан PC-ийн нэвтрүүлэг нь онлайн үзүүлэлт биш юм.

Requests expire after one minute; the PC shows a cancelable 30-second countdown.
Use **Cancel** on the phone, in Desktop settings, or in the tray before final
shutdown authorization. Shutdown is graceful, so unsaved work may block it.
“Windows accepted shutdown” is an acknowledgment, not confirmation of power-off.
If a response is lost, refresh before sending another request. Reconfirming while
the request is still valid reuses its original ID; there are no automatic shutdown
retries. Reconnection refreshes command status without replaying expired commands.

Энэ нь нийцсэн вэб бэкенд, хадгаламжийн зохицуулагч (`desktop/data.json`) болон Windows/Android-ийн бүтээн байгуулалт шаарддаг. Утас нь одоо байгаа гар утасны нууцыг ашигладаг; PC болгон тушаалыг хүлээн авах өөрийн гэсэн баталгаатай байдаг. Pusher нь зөвхөн баримтын хүчингүйдлийг хангадаг. Алсын хяналт нь үйл явдлууд, дахин эхлэх, захиалгат / дахин холболт, гарын авлага хийхээс гадна хадгаламжийн байнгын санал асуулга явуулахгүйгээр шинэчлэгддэг.
