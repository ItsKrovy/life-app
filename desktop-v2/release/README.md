# Life-ийн Windows хувилбарууд

**Release Life for Windows (WPF)** workflow нь `master` салбарын `desktop-v2/`, `web/src/modules/fasting/data/` эсвэл workflow-ийн файлд өөрчлөлт ороход ажиллана. Гараар эхлүүлэхдээ `patch`, `minor`, `major` өсөлтөөс сонгох эсвэл `version_name` талбарт хувилбарын дугаараа зааж болно. Автомат өсөлтийг R2 дээрх гарын үсэгтэй манифестын хувилбараас тооцно.

Шинэ хувилбар бэлтгэхийн өмнө workflow нь `LIFE_SECURITY_ISSUER` дээр Windows төхөөрөмжийн түлхүүрээр сесс сэргээх боломжтой эсэхийг шалгана. Шалгалт амжилтгүй бол GitHub Actions анхааруулга харуулж, түгээлтийг үргэлжлүүлнэ. Энэ тохиолдолд [issuer-ийн байршуулалтыг шалгана](../../docs/security-v2-cutover.md#native-device-continuity).

Workflow нь Windows дээр .NET 10 ашиглан аппыг хөрвүүлж, тест ажиллуулна. Татаж авах файл бүрийн хэмжээ, SHA-256 хяналтын нийлбэрийг шалгаад R2 дээрх `desktop-v2/latest.json`-ийг нөхцөлт бичилтээр шинэчилнэ. Нийтлэх оролдлого бүрд тусдаа хавтас үүсгэж, өмнөх багцыг хэвээр хадгална. Шинэчлэлтэд бүтэн x64 багц ашиглана.

Windows болон Android хувилбар нийтлэх, хуучин файлуудыг цэвэрлэх скриптүүд R2-тэй `@aws-sdk/client-s3` 3.1197.0 ашиглан холбогдоно. Node.js 24 орчинд репозиторийн үндсэн хавтсаас дараах командуудыг ажиллуулж багцуудыг суулгана. Тестүүдэд бодит R2 бүртгэл шаардлагагүй.

```bash
npm --prefix desktop-v2/release ci
npm --prefix desktop-v2/release test
```

Файл хадгалах хугацаа, долоо хоног тутмын цэвэрлэгээ, өөрчлөлт хийхгүйгээр шалгах горим болон багтаамжийн хязгаарыг [R2 ашиглах заавраас](../../docs/r2-release-storage.md) үзнэ үү.

## Нэг удаагийн конфигураци

| Байршил | Нэр | Үнэ цэнэ |
| --- | --- | --- |
| GitHub Үйл ажиллагааны нууц | `CLOUDFLARE_ACCOUNT_ID` | Одоо байгаа Cloudflare дансны ID |
| GitHub Үйл ажиллагааны нууцууд | `DESKTOP_R2_ACCESS_KEY_ID`, `DESKTOP_R2_SECRET_ACCESS_KEY` | R2 S3 объектын унших/ бичэх үнэмлэх `software-releases` хүртэл хүрээлэгдсэн |
| GitHub Үйл ажиллагааны нууц | `DESKTOP_RELEASE_SIGNING_KEY` | Манифестүүд дээр гарын үсэг зурахад зориулсан PEM-кодлогдсон RSA хувийн түлхүүр |
| GitHub Үйл ажиллагааны нууц болон Vercel Үйлдвэрлэлийн орчин | `RELEASE_WEBHOOK_SECRET` | Үүнтэй ижил санамсаргүй нууц, дор хаяж 32 тэмдэгт |
| GitHub Үйл ажиллагааны хувьсагч болон Vercel Үйлдвэрлэлийн орчин | `DESKTOP_RELEASE_PUBLIC_KEY` | Base64 кодлогдсон DER SubjectPublicKeyInfo нь RSA түлхүүртэй нийцэх болно |
| GitHub Үйл ажиллагааны хувьсагч | `DESKTOP_RELEASE_ENABLED` | Анхны суулгалт зөвшөөрөгдсөн үед `true` байлгана |

The existing Cloudflare Workers API token is used by the Storage Coordinator
workflow. This release workflow requires S3 credentials for the conditional writes.
The Vercel route uses the existing `DATABASE_URL` and `PUSHER_*` environment values.
It initializes a private notification receipt table through the existing database
schema setup. [R2 credentials](https://developers.cloudflare.com/r2/api/tokens/) · [R2 conditional writes](https://developers.cloudflare.com/r2/api/s3/conditional-operations/)

Аюулгүй орон нутгийн захиалгаар суулгах түлхүүрүүдийг үүсгэж, хувийн түлхүүрээ GitHub нууц болон аюулгүй хамгаалалтад хадгалах. Суулгасан аппликейшнүүд олон нийтийн хагас хэсгийг засах.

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

## Бүртгэх, баталгаажуулах

1. Вэб маршрутууд болон Vercel орчны хувьсагчдыг байршуулах. Гарын үсэг зураагүй суулгагч болон тусгаарлагдсан шинэчлэлийн туршилтын хувьд **Windows (WPF) **-ийг Life-д зориулж барьж байлгах**.
2. Авторизацсан дараа `DESKTOP_RELEASE_ENABLED=true`-ийг тохируулж, хүссэн нэмэгдэлтэй `master` дээр Life-ийг Windows (WPF) **-д зориулж гаргана уу. Инсталяторын ажлын товчлолын холбоосыг баталгаажуулж, вэб хууц алхам амжилттай явагдана.
3. Дахин чиглүүлэх дүрмийг тохируулсны дараа `https://download.glpzghoo.space/desktop-v2/download`-аас татаж аваарай. Вэб хувилбар нь `https://glpzghoo.vercel.app/api/releases/download` юм.
4. Windows туршилтын компьютер дээр хувилбарыг суулгана уу. Life-ийг холбоод програмыг Pusher-д захиалагдах боломжтой болгоно уу. Програм ажиллаж байхад нь хоёр дахь зөвшөөрөгдсөн хувилбарыг нийтэлнэ үү. Татаж авах хугацаа дууссан эсэхийг шалгах, хүлээлтээ дахин эхлүүлэхээр халаагч засвар нээлттэй үлдээгээрэй. Засварлахыг хадгалж, Life-ийг шинэ хувилбар руу автоматаар дахин эхлүүлэхээ баталгаажуулна уу. **Сэтгэлүүд → Аппликейн шинэчлэлтүүд**-ийн доор хувилбарыг шалгана уу.
5. Саатуулсан үйл явдлыг туршихын тулд хэвлэхээс өмнө туршилтын компьютерээ тасалж, хэвлэсний дараа дахин холбох эсвэл дахин эхлүүлнэ үү. Гаргаар дахин туршихын тулд **Show updates** ашиглана уу.

Орон нутгийн Windows тоног төхөөрөмж нь тусдаа аппликейшний ID болон буцалтгүй дамжуулалтыг ашигладаг. Энэ нь гарын үсэг татгалзсан, буцалтгүй татаж авсан, зарлиггүйгээр сэргээсэн, давтагдал устгасан, нээлттэй засварлалтын дараа шинэ хувилбар руу дахин эхлүүлсэн байдлыг баталгаажуулдаг.

## Эргүүлэлт

- **Манефест үйлдэхээс өмнө бүтээн байгуулалт эсвэл борлуулалт бүтэлгүйтдэг.** Ажлын урсгалыг дахин ажиллуул. Хамгийн сүүлд нийтлэгдсэн хувилбар нь үнэний эх сурвалж хэвээр байна. Хуучин хэсэгчилсэн борлуулалт 30 хоногийн дараа цэвэрлэх боломжтой болно.
- **Номлогдсоны дараа мэдэгдэл бүтэлгүйтдэг.** Үүнтэй адил ажлын урсгалыг дахин ажиллуул. Хөгжүүлэх, дахин холбох болон гарын хяналт Pusher-аас хараат бус байдлаар гарын үсэг зурсан R2 түгээлийг ашигладаг.
- **Номлогдсон хувилбар нь алдаатай.** Суулгасан үйлчлүүлэгчид урагшлахын тулд сайн мэддэг эх үүсвэрийг дээд хувилбар болгон бүтээх. Одоогийн манифест объектыг R2-д хувилбарын бүртгэл болгон хадгалах. Яаралтай завсарлахын тулд засвар бэлтгэх үед олон нийтийн манифест замыг түр зогсооно. Засварласан манифест батлагдсаны дараа блокийг нь арилгаж, олон нийтийн харагдахуйц байдлыг шалгах, мэдэгдэл хүргэх зорилгоор уг ажлыг дахин ажиллуул. Аппликэйшн нь үе шаттай багцыг хэрэглэхээс өмнө гарын үсэг зурсан манифестиг дахин шалгадаг. `DESKTOP_RELEASE_ENABLED`-ийг зогсоох нь ирээдүйн релизүүдийг зогсооно.
- **Тэмдэглэлийн түлхүүр алга болсон эсвэл эвдэрсэн.** Бараалахыг зогсоож, шинэ найдвартай суулгагчг өөр олон нийтийн түлхүүртэй хуваарилах. Одоогоор байгаа суулгагууд анхны түлхүүрээ тавиад, өөр суулгагч хэрэгтэй.
