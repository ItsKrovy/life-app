# Life · Миний хувийн орон зай

Life-д өдөр тутмын зарлага, дансны үлдэгдэл, хадгаламж, цалин, төлбөр болон хувийн тэмдэглэлээ хөтөлнө. Мацаг, Солонгос хэлний дүн, үзэх жагсаалт, халаагуурын хуваарь зэрэг тусдаа хэсгүүдтэй.

| Хавтас | Хувилбар |
| --- | --- |
| `web/` | TanStack Start дээрх вэб апп. Vercel дээр ажиллана. |
| `mobile/` | Kotlin, Jetpack Compose дээрх Android апп. |
| `desktop-v2/` | Windows-ийн үндсэн WPF апп. |
| `desktop/` | Windows-ийн өмнөх Tauri апп. |
| `storage-coordinator/` | Баримт бичгийн хадгалалт, синкийг зохицуулах үйлчилгээ. |

Нэгдсэн өгөгдөл Supabase Postgres-д хадгалагдана. JSON баримт бичгийг `documents`, байршуулсан файлыг `files` хүснэгтэд хадгалдаг. Санхүүгийн тооцоог вэб сервер эсвэл хөтөч дээр хийдэг. Үндсэн валют нь төгрөг (₮).

## Вэб апп ажиллуулах

```bash
cd web
npm install
npm run dev
```

`.env`-ийн тохиргоог [вэбийн заавраас](web/README.md) үзнэ үү. Үндсэн хувьсагчид `APP_PASSWORD`, `DATABASE_URL`, `SMS_SECRET`, `MOBILE_SECRET`, `PUSHER_*` багтана.

```bash
cd web
npm test
npm run typecheck
npm run build
```

Vercel Blob-д байгаа хуучин `spend/data.json` болон `state/planner.json`-ийг Postgres руу шилжүүлэх бол `web/` дотроос `npm run migrate:blob` ажиллуулна. Синк болон хадгалалтын дэлгэрэнгүйг [баримт бичгээс](web/docs/storage-architecture.md) үзнэ үү.

## Android апп бүтээх

Android код өөрчлөгдөх бүрд APK-г дахин бүтээнэ. JDK 21 болон Android SDK суулгаж, `JAVA_HOME`, `ANDROID_HOME`-ийг тухайн төхөөрөмжийн замаар тохируулна.

```bash
cd mobile
./gradlew :app:testDirectDebugUnitTest
./gradlew :app:assembleDirectRelease
```

R2-д түгээх APK нь `mobile/app/build/outputs/apk/direct/release/` дотор гарна. Шинэчлэлийг өмнөх суулгац дээр суулгахын тулд ижил release түлхүүрээр гарын үсэг зурна. `keystore.properties` болон түлхүүрийн файлыг Git-д оруулахгүй. [Android-ийн дэлгэрэнгүй заавар](mobile/README.md)

Android апп `GET /api/kotlin` дуудахдаа `x-mobile-secret` ашигладаг. Вэбийн нэвтрэх cookie хэрэглэхгүй. `x-timezone` толгойд төхөөрөмжийн IANA бүсийг илгээнэ. Жишээ нь `Asia/Ulaanbaatar`. Өгөгдлийн хувилбар `1`. Pusher-ийн `spend` сувгийн `expense-added` үйл явдал шинэ зарлагыг шууд мэдээлнэ.

Банкны SMS-ийг MacroDroid эсвэл Android аппын сонголтоор идэвхжүүлдэг дамжуулалтаар `POST /api` руу илгээж болно. Сервер мессежийн хэшээр давхардлыг шүүнэ. Android-ийн дамжуулалт анхдагчаар унтраалттай.

Шуурхай команд, Life Inbox болон Android мэдэгдлийн шалгалтыг [Quick Commands ба Life Inbox заавраас](docs/quick-commands-and-life-inbox.md) үзнэ үү.

## Windows апп бүтээх

Репозиторийн үндсэн хавтсаас Windows-ийн .NET 10 SDK ашиглан бүтээнэ.

```powershell
dotnet build desktop-v2/desktop-v2.slnx -c Release
desktop-v2/installer/package.ps1
```

Суулгагч болон SHA-256 файл `desktop-v2/dist/` дотор гарна. [Windows-ийн дэлгэрэнгүй заавар](desktop-v2/README.md)

## Солонгос хэлний дүн

Вэб болон Android дээр долоо хоногийн авсан оноо, дээд оноо, тэмдэглэл хөтөлж, өмнөх дүнгээ засах боломжтой. Дүнг `korean/data.json` баримт бичигт хадгалж синк хийнэ. Вэбийн өгүүлбэрийн дасгалын бичвэр тухайн хөтөчид хадгалагдана.
