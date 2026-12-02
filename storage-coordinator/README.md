# Life хадгаламжийн зохицуулагч

3-р байр суурь нь шинэчлэлийн захиалга, үйл ажиллагааны хүлээн авах бичиг, сэргээх ачаалал, удаан эдэлгээтэй давтагдахуйц сэрэмжлүүлэгт зориулан баримт бүрт Cloudflare удаан эдэлгээтэй объектыг ашигладаг. Live горимд Cloudflare D1, Vercel Blob, Supabase гэсэн дарааллаар баримтын хувилбарыг хадгална. Зөвхөн хүлээн зөвшөөрөгдсөн толгойнууд л үйлчлдэг. Таван аппликейшний баримт бичиг оролцоно; файлууд болон FX нь Postgres-д үлддэг.

**Тохируулалт, оношилгоо, нүүлгэн шилжилт, cutover болон rollback тушаалууд:** [хадгалах-setup.md](../web/docs/storage-setup.md).

Өмнөх README нь аль хэдийн хэрэгжүүлсэн бүрэлдэхүүн хэсгүүдийг суулгах боломжгүй төсөл гэж буруу тодорхойлсон бөгөөд хуучин бичгэгчдийг хүйтэхээс өмнө үржүүлэхийг санал болгосон. Шинэ гүйлтийн номыг дагаж мөрдөх. Суулгах болон үйлдвэрлэлийн хязгаарлалт нь орон нутгийн туршилтаас тусдаа байдаг.

24-р талыг ашигла (Wrangler-д дор хаяж 22-р талыг шаарддаг), дараа нь:

```bash
npm ci
npm run types
npm run typecheck
npm test
npm run build
```

`build` нь цэвэр гүйлт юм; `deploy` нь байршуулсан ажилтныг өөрчилдөг. Нууц нь Wrangler нууцлалд багтдаг, хэзээ ч JSON конфигурацид хамаарахгүй. Туршилтын холболт нь үйлдвэрлэлийн URL болон нэрний орон зайгаас тусгаарлагдсан байдаг; DO гүйлтийн туршилтын үеэр хандивлагчдыг инээдэг.

## Автомат байршуулалт

`Deploy storage coordinator` GitHub үйлдлийн ажлын урсгал нь `storage-coordinator/**`, хуваалцсан `web/src/lib/storage-protocol.ts`, хуваалцсан оройн баталгаажуулагч `web/src/modules/fasting/lib/types.ts` эсвэл сурталчилгааны ажлын урсгалыг өөрчлөх `master` руу түрүүлснээр ажиллана. Энэ нь 24-р цэгтэй хаалттай хамааралтуудыг суулгадаг, хувилбарыг шалгах, турших, сурталчилгааны хуурай гүйлтийг хийдэг, дараа нь Wrangler-ийн бүртгэгдсэн конфигурациар `life-storage-coordinator`-ийг сурталчилгаа хийдэг. Сурталчилгаа нь нэг нэгээр ажиллана.

Та мөн одоогийн бэкендийг өөр кодын өөрчлөлтгүйгээр дахин байршуулахын тулд `master`-г сонгож **Үйл ажиллагаа → Хадгаламжийн зохицуулагчийг байршуулах → Ажлын урсгалыг ажиллуулах**-ээс гарын авлагаар ажиллуулж болно.

Хэрэв Марафон `400: Choose a valid start in the past and a positive duration.`-ийг мэдээлвэл зохицуулагч нь Марафон дэмжлэгийн өмнөх үеийн баталгаажуулагчаар хэвээр байна. Одоогийн зохицуулагчийг байршуулан, дараа нь нөлөөлсөн төхөөрөмж дээр синхронижуулалтыг дахин туршаарай. Веб болон зохицуулагч аль аль нь `plannedDurationSeconds: null`-ийг хүлээн зөвшөөрөх ёстой; зөвхөн вэбээ байршуулах нь хуучин ажилтныг өөрөөр хэлбэл хүчин төгөлдөр болох Марафон хадгаламжийг үгүйсгэхэд хүргэдэг.

Эхний суулгахын өмнө GitHub Ажиллагуудад эдгээр хадгаламжийн нууцуудыг тохируулах:

- `CLOUDFLARE_API_TOKEN`: зорилтот дансанд Workers-г байршуулах зөвшөөрөлтэй тэмдэгт.
- `CLOUDFLARE_ACCOUNT_ID`: `life-storage-coordinator`-г агуулдаг данс.

Токен тохируулахын тулд [Cloudflare-ийн GitHub үйлдлийн баталгаажуулалтын гарын авлага](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/#1-authentication)-ийг үзнэ үү. Хадгаламжийн тохируулалтын гүйлтийн номонд тодорхойлсноор Runtime Worker нууцыг Cloudflare-д аль хэдийн тохируулж байх ёстой.

Бүртгэгдсэн үйлдвэрлэлийн конфигураци нь `STORAGE_MODE=live` болон `BOOTSTRAP_PROVIDER=supabase` ашигладаг. Шинэ нүүлгэн шилжүүлэлт нь эхлээд `STORAGE_MODE=bootstrap` ашиглах ёстой бөгөөд энэ нь хэвийн аппликейшний бичлэгийг үгүйсгэдэг. Supabase хувилбар нь эхлүүлэх хувилбарын Blob үйлдлээс зайлсхийж, хүлээгдэж буй Blob засварын ажлуудыг удаан хугацаагаар хадгалдаг. Энэ нь хоёр үйлчилгээ үзүүлэгч давтагдсан гэсэн үг биш юм. Хүндэтгэгдсэн идэвхжүүлэлтийн дараа `STORAGE_MODE=live`-г тохируулна. Live горим нь `BOOTSTRAP_PROVIDER=supabase` байсан ч тохируулсан D1 санг эхэлж шалгаад, дараа нь Blob болон Supabase-г шалгана. Энэ тохируулга нь `STORAGE_MODE=bootstrap`-ийн үед зөвхөн Blob-д хандах боломжийг хойшлуулдаг.

`GET /health?check=providers` нь давтагдал төгсгөлийн цэг рүү баталгаажуулж, баримт бичиг бичихгүйгээр нэр орон зай / хүснэгтийн бэлэн байдлыг шалгадаг. Гэмтэл гарсан тохиолдолд `no_provider_accepted` тайланг ханган нийлүүлэгч бүрт зориулсан аюулгүй алдааны кодоор илгээдэг. Бүх маршрутууд нь зохицуулагчийн хуваалцах нууцыг шаарддаг. хүлээн зөвшөөрөгдсөн толгой нь тэдний бүрэн удаан эдэлгээтэй ачаалалтай байдаг. Шинэчилсэн хувилбарыг дуудахгүйгээр 24 цагаас доош хугацаатай байх үед одоогийн толгойг дахин ашиглаж уншдаг. Commits нь аль хэдийн суулгалыг баталгаажуулж, шинэ толгойн баталгааг атомын хэлбэрээр бүртгэдэг; энэ кэш нь нүүлгэн шилжүүлэлтээс амьд үлдэж, шинэ шинэчилсэн хувилбарын харагдахыг хэзээ ч хойшлуулдаггүй. Хугацаа дууссаны дараагийн уншилт D1, Blob, Supabase гэсэн дарааллаар хуулбаруудыг шалгана. Бүх хуулбарыг унших боломжгүй үед зохицуулагч баталгаажсан хувилбарыг өөрийн хадгалалтаас буцаана. Хамтгасан шалгалт нь нэг хүсэлт хуваалж чадахгүй бөгөөд шинэчилсэн хувилбарыг орлож болно.

Бутстрап бус commit бүр нь удаан эдэлгээтэй эффектүүдийн ажлыг хадгалдаг. Vercel эффектүүдийн төгсгөлийн цэг нь бүх баримтын замын Pusher баримтын хүчингүй байдлыг нийтэлдэг бөгөөд Spend-ийн үйлдлийн тэмдэглэл / зардлын эффектүүдийг хадгалдаг. Удахгүй мэдэгдэлүүд автоматаар дахин туршиж үзнэ. Нийтлэгдсэн эффектүүдийн хянагч бэлэн болтол зохицуулагчаас өмнө нийцсэн вэб бэкендийг байршуулах. Хуучин үйлчлүүлэгчид одоо байгаа шинэчлэлийн хуваарийг нь дахин бүтээн байгуулах / дахин ачаалах хүртэл үргэлжлүүлж болно. [client-sync.md](../web/docs/client-sync.md)-г үзнэ үү.

Үйлдвэрлэлийн нотлох баримт хэрэгтэй хэвээр байгаа анхны зураг төсөл, нэвтрүүлэх хаалгуудын талаар [хадгалах архитектур](../web/docs/storage-architecture.md)-г үзнэ үү.

## Блоб ганцаараа офлайн тайлан гаргадаг

Тэмдэг тэмдэг нь ажилтны `BLOB_READ_WRITE_TOKEN`-ийг ашиглан ажилтны Blob-ийг шалгадаг. Ажиллаж буй Vercel байршуулалт эсвэл амжилттай орон нутгийн Blob хүсэлт нь ажилтны нууцыг баталгаажуулахгүй. Тэмдэг тэмдэгний хэрэгслийн зөвлөмжид аюулгүй алдааны кодыг харахын тулд зохицуулагч болон вэб оношилгоо хоёулаа байршуулах; давтагдал алдаа нь `replication_pending` бүртгэлийн кодыг мөн хамардаг.

- `blob_access_denied`: зориулалттай хувийн дэлгүүрийн Хөдөлмөрийн тэмдэгтийг шинэчлэх.
- `blob_store_not_found`: тэмдэгт нь одоо байгаа дэлгүүртэй холбоотой эсэхийг шалгаарай.
- `blob_store_suspended`: дэлгүүрийн хэрэглээ, төлбөрийн байдлыг шалгана уу.
- `blob_rate_limited`: хүсэлтийн хязгаарыг шалгана; удаан эдэлгээтэй засварын ажил аль хэдийн дахин туршиж байна.
- `timeout` эсвэл `blob_service_unavailable`: Worker-to-Blob боломжийг шалгаарай.

`web/.env` нь зориулагдсан хувийн дэлгүүрийн тэмдэгт агуулгатай гэдгийг баталгаажуулсны дараа зөвхөн нууцыг хадгаламжийн үндсээс синхронижуулна (Cloudflare баталгаажуулалтыг шаарддаг):

```bash
node --env-file=web/.env -e 'const token = process.env.BLOB_READ_WRITE_TOKEN; if (!token) throw Error("Missing Blob token"); process.stdout.write(token)' | (cd storage-coordinator && npx wrangler secret put BLOB_READ_WRITE_TOKEN)
```

Хадгаламжийн тэмдгийг ашиглан дахин шалгаарай. хүлээн зөвшөөрөгдсөн баримтын хувилбарууд нь `production/`-ийн дор өөрчлөгдөөгүй, хувилбарын зургийг авах боломжтой; хуучин Blob JSON зам шинэчлэгдээгүй. Засах засвар нь баримтуудыг дахин нүүлгэн шилжүүлэхгүй эсвэл устгахгүйгээр автоматаар дахин туршиж үзнэ.

## Модулийн баримтыг нэмэх

Координатор `web/src/lib/storage-protocol.ts`-аас зөвшөөрөгдсөн баримт бичгийн замыг импортолж байна. Энэ жагсаалт өөрчлөгдөх бүрт координаторыг байршуулах; зөвхөн вэб аппликейшнийг байршуулах нь амьд Worker-ийг `400 invalid_path`-тай шинэ замыг үгүйсгэхэд хүргэдэг.

Солонгосын ангиуд `korean/data.json` ашигладаг. Шинэ нууц, өгөгдлийн сангийн хүснэгт эсвэл гарын шилжилт шаардлагагүй. Вэб бэкенд нь алга болсон баримтыг эхний уншилтдаа нөхцөлтэй зохицуулагчийн дамжуулан эхлүүлнэ. Шинэчилсэн вэб бэкенд болон зохицуулагчийг нэвтрүүлж, дараа нь вэб болон Android дээр бичлэгчийг шинэчлээрэй.

## D1 migration and backfill

From `storage-coordinator`, run the coordinator typecheck, tests, and dry-run build before applying a production migration. Apply the D1 schema separately from the existing Durable Object migrations. Wrangler needs access to the target account and its D1 database for the remote migration.

```bash
npx wrangler d1 migrations apply life-documents --local
npx wrangler d1 migrations apply life-documents --remote
npm run deploy
```

Keep `BOOTSTRAP_PROVIDER=supabase`. Live commits try D1, then Blob, then Supabase. The Durable Object retains the committed head and retries outstanding copies. `GET /health?check=status` reports the D1, Blob, and Supabase checks independently.

Run these commands with the intended coordinator URL and secret in the environment. The example loads them from the existing web environment file.

```bash
node --env-file=../web/.env --import tsx scripts/backfill-d1.ts --backfill
node --env-file=../web/.env --import tsx scripts/backfill-d1.ts --verify
```

Backfill queues a copy of each initialized document's current committed revision, including deletion markers. It preserves existing operation receipts and emits no Pusher events. Re-run verification after the alarm drains. Verification reads D1 and checks each copy against the current coordinator revision and hash. It exits nonzero for pending copies or request failures. Uninitialized documents have no snapshot to copy and will replicate when created.
