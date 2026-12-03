import { format } from 'date-fns'
import {
  CloudDownload,
  CloudUpload,
  Download,
  Trash2,
  Upload,
} from 'lucide-react'
import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { toast } from 'sonner'
import { downloadBlob } from '@/lib/download'
import { useEstimates } from '@/modules/subscriptions/lib/use-estimates'
import { subscriptionsStore } from '@/modules/subscriptions/lib/store'
import { LoanManager } from '../components/LoanManager'
import { CategorySettings } from '../components/CategorySettings'
import { RefreshBalanceButton } from '../components/RefreshBalanceButton'
import { DailyDefaultForm, RevenueForm } from '../components/RevenueForm'
import { SpendToggles } from '../components/SpendToggles'
import {
  useAppData,
  useClearAllData,
  useCloudSync,
  useLoans,
  useSetBudget,
  useSetPaydayKeep,
  useSyncState,
  useUpdateSettings,
} from '../hooks/useFinance'
import { activeLoans } from '../lib/loans'
import { exportData, importData } from '../lib/storage'
import { formatMoney } from '../lib/format'
import { survivalWithBillHold } from '../lib/bill-hold'
import { latestRevenue } from '../lib/revenue'
import { DEFAULT_CURRENCY } from '../types'
import { BetPauseLink } from './pause'

const CURRENCIES = ['MNT', 'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'INR', 'CHF']

export function SettingsPage() {
  const { data } = useAppData()
  const { budget, settings, revenue: revenueConfig } = data
  const { data: loans = [] } = useLoans()
  const setBudget = useSetBudget()
  const setPaydayKeep = useSetPaydayKeep()
  const updateSettings = useUpdateSettings()
  const clearAll = useClearAllData()
  const { pull, push } = useCloudSync()
  const { status, error: syncError } = useSyncState()
  const fileRef = useRef<HTMLInputElement>(null)

  const [dailyLimit, setDailyLimit] = useState('')
  const [paydayKeepDraft, setPaydayKeepDraft] = useState('')
  const [smsSenderDraft, setSmsSenderDraft] = useState<string | null>(null)
  const [currencyDraft, setCurrency] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [exportError, setExportError] = useState(false)
  const currency = currencyDraft ?? settings?.currency ?? DEFAULT_CURRENCY
  const smsSender = smsSenderDraft ?? settings?.smsSender ?? ''

  function handleBudget(e: FormEvent) {
    e.preventDefault()
    const n = Number(dailyLimit || budget?.dailyLimit)
    if (!Number.isFinite(n) || n <= 0) {
      setMessage('Өдөр тутмын хүчин төгөлдөр хязгаарыг оруул')
      return
    }
    void setBudget
      .mutateAsync({
        dailyLimit: n,
        monthlyLimit: budget?.monthlyLimit,
      })
      .then(() => {
        setMessage('Өдрийн хязгаарыг шинэчилсэн')
        setDailyLimit('')
      })
  }

  function handlePaydayKeep(e: FormEvent) {
    e.preventDefault()
    if (paydayKeepDraft.trim() === '') {
      setMessage('Цалин хүртэл нөөцлөх хэмжээг оруулна уу')
      return
    }
    const n = Number(paydayKeepDraft)
    if (!Number.isFinite(n) || n < 0) {
      setMessage('Боловсруулах өдрийн хүчин төгөлдөр хэмжээг оруулна уу')
      return
    }
    void setPaydayKeep.mutateAsync(n).then(() => {
      setMessage(
        n > 0
          ? 'Цалин хүртэл нөөцлөх дүнг шинэчиллээ. Энэ дүнг илүүдэл, төсөв нөхөх тооцоонд зарцуулах боломжтой гэж үзэхгүй.'
          : 'Цалин хүртэл нөөцлөх дүнг арилгалаа',
      )
      setPaydayKeepDraft('')
    })
  }

  function handleCurrency(e: FormEvent) {
    e.preventDefault()
    void updateSettings
      .mutateAsync({ currency })
      .then(() => setMessage('Валюта шинэчилсэн'))
  }

  function handleSmsSender(e: FormEvent) {
    e.preventDefault()
    const next = smsSender.trim()
    void updateSettings
      .mutateAsync({
        smsSender: next || undefined,
      })
      .then(() => {
        setSmsSenderDraft(null)
        setMessage(
          next
            ? `Банкны SMS илгээгч тохирсон ${next}`
            : 'Банкны SMS илгээгчийн тохиргоог арилгалаа. Үлдэгдэл шинэчлэхэд орлого, зарлагын хамгийн сүүлийн SMS-ийг ашиглана.',
        )
      })
  }

  function handleExport() {
    setExportError(false)
    try {
      const blob = new Blob([exportData()], { type: 'application/json' })
      downloadBlob(blob, `spendly-backup-${new Date().toISOString().slice(0, 10)}.json`)
      toast.success('Зарлагын нөөц файлыг татаж эхэллээ')
    } catch {
      setExportError(true)
    }
  }

  function handleImport(file: File) {
    const reader = new FileReader()
    reader.onload = () => {
      void importData(String(reader.result)).then((result) => {
        if (result.ok) {
          setMessage('Импортолсон өгөгдлийг хадгаллаа. Дахин ачаалж байна…')
          window.setTimeout(() => window.location.reload(), 400)
        } else {
          setMessage(result.error)
        }
      })
    }
    reader.readAsText(file)
  }

  const currentDaily = budget?.dailyLimit ?? 0
  const currentCurrency = settings?.currency ?? DEFAULT_CURRENCY
  const latest = revenueConfig ? latestRevenue(revenueConfig) : null
  const pendingLoans = activeLoans(loans)
  const rawSubscriptions = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  )
  const { data: subscriptions } = useEstimates(rawSubscriptions)
  const survival = survivalWithBillHold(data, new Date(), subscriptions)

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">ЗАРЛАГА</p>
          <h1>Тохиргоо</h1>
        </div>
      </header>

      {message && <div className="toast-inline">{message}</div>}

      <div className="settings-grid">
        <CategorySettings />
        <section className="card">
          <h2>Үүлэн синк</h2>
          <p className="muted settings-desc">
            Төлөв: <strong>{status}</strong>
            {syncError ? ` — ${syncError}` : ''}
          </p>
          <div className="btn-row" style={{ marginTop: '0.75rem' }}>
            <button
              type="button"
              className="btn secondary"
              disabled={pull.isPending}
              onClick={() => {
                void pull.mutateAsync()
                  .then(() => setMessage('Үүлэн сангаас хамгийн сүүлийн хувилбарыг татлаа'))
                  .catch((e: unknown) =>
                    setMessage(e instanceof Error ? e.message : 'Татаж чадаагүй'),
                  )
              }}
            >
              <CloudDownload size={16} /> Үүлэн сангаас татах
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={push.isPending}
              onClick={() => {
                void push.mutateAsync()
                  .then(() => setMessage('Орон нутгийн өгөгдлийг үүлд шилжүүлэв'))
                  .catch((e: unknown) =>
                    setMessage(e instanceof Error ? e.message : 'Үүлэн санд хадгалж чадсангүй'),
                  )
              }}
            >
              <CloudUpload size={16} /> Үүлэн санд хадгалах
            </button>
          </div>
        </section>

        <section className="card">
          <h2>Үлдэгдэл, дуусах огноо</h2>
          <p className="muted settings-desc">
            Шинэ үлдэгдэл хадгалахад төлөөгүй зээл байгаа эсэхийг асууна. Сүүлийн алхамд эхлэх үлдэгдлийг харуулна. «Үгүй» гэвэл үйлдлийг бүхэлд нь цуцална. Өдрийн зарлага, илүүдэл шинээр тоологдоно. Авах жагсаалтын зорилго хэвээр үлдэж, төлөөгүй зээл архивлагдана. Өмнөх зарлагыг Гүйлгээ → Өмнөх мөчлөгүүд хэсгээс харна.
          </p>
          <p className="muted settings-desc">
            {revenueConfig?.endDate ? (
              <>
                Дуусах огноо:{' '}
                <strong>
                  {format(
                    new Date(revenueConfig.endDate + 'T12:00:00'),
                    "yyyy.MM.dd",
                  )}
                </strong>
                .
              </>
            ) : (
              <>Дуусах огноо тохируулаагүй байна.</>
            )}
            {latest && (
              <>
                {' '}
                {survival.budgetReset ? 'Төсвийн үндэслэл' : 'Сүүлчийн үлдэгдэл'}{' '}
                <strong>{formatMoney(survival.budgetReset?.balance ?? latest.amount, currentCurrency)}</strong> дээр{' '}
                {format(new Date((survival.budgetReset?.date ?? latest.receivedOn) + 'T12:00:00'), "yyyy.MM.dd")}.
              </>
            )}
            {revenueConfig?.saveThisMonth && (
              <>
                {' '}
                Санах{' '}
                <strong>{revenueConfig.savePercent ?? 10}%</strong> энэ цикл.
              </>
            )}
            {(revenueConfig?.paydayKeep ?? 0) > 0 && (
              <>
                {' '}
                Цалин хүртэл нөөцлөх{' '}
                <strong>
                  {formatMoney(revenueConfig?.paydayKeep ?? 0, currentCurrency)}
                </strong>
                .
              </>
            )}
            {survival.awaitingBalance && (
              <>
                {' '}
                <span className="text-bad">
                  Мөчлөг дууссан. Шинэ үлдэгдэл оруулна уу.
                </span>
              </>
            )}
          </p>
          <RevenueForm currency={currentCurrency} />
        </section>

        <section className="card">
          <h2>Цалин хүртэл нөөцлөх</h2>
          <p className="muted settings-desc">
            Мөчлөг дуусахад дансандаа үлдээх дүн. Үлдэгдэл, өдрийн төсөв, хэтрэлт нөхөх тооцоонд үүнийг зарцуулах боломжгүй нөөц гэж үзнэ. Жишээ нь 3 хоног зарлагагүй байж төсвөө нөхөх байсан бол ₮200,000 нөөцөлснөөр 4–5 хоног болж болно.
          </p>
          <p className="muted settings-desc">
            Одоогийн байдал:{' '}
            <strong>
              {(revenueConfig?.paydayKeep ?? 0) > 0
                ? formatMoney(revenueConfig?.paydayKeep ?? 0, currentCurrency)
                : 'тогтоосонгүй'}
            </strong>
          </p>
          <form className="settings-form" onSubmit={handlePaydayKeep}>
            <label htmlFor="paydayKeep">Цалин хүртэл нөөцлөх</label>
            <input
              id="paydayKeep"
              type="number"
              min="0"
              step="any"
              placeholder={
                (revenueConfig?.paydayKeep ?? 0) > 0
                  ? String(revenueConfig?.paydayKeep)
                  : 'e.g. 200000'
              }
              value={paydayKeepDraft}
              onChange={(e) => setPaydayKeepDraft(e.target.value)}
            />
            <div className="btn-row">
              <button
                type="submit"
                className="btn primary"
                disabled={setPaydayKeep.isPending}
              >
                Нөөцийн дүнг хадгалах
              </button>
              {(revenueConfig?.paydayKeep ?? 0) > 0 && (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={setPaydayKeep.isPending}
                  onClick={() => {
                    void setPaydayKeep.mutateAsync(0).then(() => {
                      setMessage('Цалин хүртэл нөөцлөх дүнг арилгалаа')
                      setPaydayKeepDraft('')
                    })
                  }}
                >
                  Арилгах
                </button>
              )}
            </div>
          </form>
        </section>

        <section className="card">
          <h2>Үлдэгдэл шинэчлэх</h2>
          <p className="muted settings-desc">
            Утас руу Pusher-ээр хүсэлт илгээж, банкны сүүлийн SMS-ээс үлдэгдэл, өдрийн төсөв, нөхөх хоногийг шинэчилнэ. Утасны мэдэгдэл хүлээн авах үйлчилгээ ажиллаж байх ёстой. Олон банкны SMS авдаг бол утсанд харагдах илгээгчийн нэр эсвэл дугаарыг оруулна уу. Жишээ нь TDB.
          </p>
          <p className="muted settings-desc">
            Одоогийн илгээгч:{' '}
            <strong>{settings?.smsSender?.trim() || 'Банкны орлого, зарлагын бүх SMS'}</strong>
          </p>
          <form className="settings-form" onSubmit={handleSmsSender}>
            <label htmlFor="smsSender">Банкны SMS илгээгч</label>
            <input
              id="smsSender"
              type="text"
              placeholder="Жишээ нь TDB"
              value={smsSender}
              onChange={(e) => setSmsSenderDraft(e.target.value)}
            />
            <div className="btn-row">
              <button
                type="submit"
                className="btn primary"
                disabled={updateSettings.isPending}
              >
                илгээгчийг хадгалах
              </button>
              <RefreshBalanceButton />
            </div>
          </form>
        </section>

        <section className="card">
          <h2>Зарлагын бүртгэл</h2>
          <p className="muted settings-desc">
            SMS-ээр автоматаар үүссэн мөчлөгт зарлагын бүртгэл анх унтраалттай байна. Шинэ зарлага нэмэхийн тулд бүртгэлийг асаана уу. Банкны орлого, зарлага гүйлгээнд харагдаж, үлдэгдлийг шинэчилнэ. Өдрийн хязгаар хэвээр байх бөгөөд хэтэрвэл хэдэн хоног зарлагагүй байхыг тооцож харуулна. Өнөөдөр хэсгийн «Үлдэгдлээс дахин тооцох» үйлдэл өнөөдрөөс шинэ тооцоо эхлүүлж, үлдэгдлээр өдрийн шинэ хязгаар тогтооно.
          </p>
          <SpendToggles />
        </section>

        <section className="card">
          <h2>Зээл</h2>
          {pendingLoans.length > 0 && (
            <p className="muted settings-desc">
              {pendingLoans.length} хүлээлттэй байна
            </p>
          )}
          <LoanManager
            loans={loans}
            currency={currentCurrency}
            dailyPace={currentDaily > 0 ? currentDaily : undefined}
            onMessage={setMessage}
          />
        </section>

        {survival.setupMode !== 'balance' && <section className="card">
          <h2>Өдөр тутмын дутуу хэмжээ</h2>
          <p className="muted settings-desc">
            Одоогийн байдал:{' '}
            <strong>
              {currentDaily > 0
                ? formatMoney(currentDaily, currentCurrency)
                : 'тогтоосонгүй'}
            </strong>
          </p>
          <DailyDefaultForm currency={currentCurrency} />
          <div className="settings-divider" />
          <form className="settings-form" onSubmit={handleBudget}>
            <label htmlFor="dailyLimit">Өдрийн хязгаарыг хэтрүүлнэ</label>
            <input
              id="dailyLimit"
              type="number"
              min="1"
              step="any"
              placeholder={currentDaily > 0 ? String(currentDaily) : 'e.g. 50000'}
              value={dailyLimit}
              onChange={(e) => setDailyLimit(e.target.value)}
            />
            <button type="submit" className="btn primary">
              Өдрийн хязгаарыг хадгалах
            </button>
          </form>
        </section>}

        <section className="card">
          <h2>Валют</h2>
          <form className="settings-form" onSubmit={handleCurrency}>
            <label htmlFor="currency">Валютын код</label>
            <select
              id="currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button type="submit" className="btn primary">
              Валютыг хэмнэх
            </button>
          </form>
        </section>

        <section className="card">
          <h2>Санах болон сэргээх</h2>
          <div className="btn-row">
            <button type="button" className="btn secondary" onClick={handleExport}>
              <Download size={16} /> Экспортын мэдээлэл
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={16} /> Импортын мэдээлэл
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) handleImport(f)
              }}
            />
          </div>
          {exportError && <p role="alert" className="text-sm text-destructive">Зарлагын нөөц файлыг татаж чадсангүй. Дахин оролдоно уу.</p>}
        </section>

        <div><BetPauseLink /></div>

        <section className="card danger-zone">
          <h2>Аюултай бүс</h2>
          <p className="muted settings-desc">
            Зардлууд, архив, төсөв, одоогийн тэнцвэр, зээл, зорилгод зориулсан хэмнэлт, тохиргоог арилгах (орон нутгийн + хоосон хэсгийг үүлд шилжүүлнэ). Logs хуудсанд үйлдлийн журмыг хадгалдаг.
          </p>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              if (
                confirm(
                  'Бүх өгөгдлийг устгах уу? Үүнийг буцааж болохгүй (хэрэв шаардлагатай бол эхлээд экспортлох).',
                )
              ) {
                void clearAll.mutateAsync().then(() => {
                  setMessage('Бүх өгөгдлийг цэвэрлэв')
                })
              }
            }}
          >
            <Trash2 size={16} /> Бүх өгөгдлийг арилгах
          </button>
        </section>
      </div>
    </div>
  )
}
