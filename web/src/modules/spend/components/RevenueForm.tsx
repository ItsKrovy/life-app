import { addDays, endOfMonth, format, startOfDay } from 'date-fns'
import { Link } from '@tanstack/react-router'
import { Banknote, Coins } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import {
  useAddRevenue,
  useAppData,
  useRevenue,
  useSetDailyDefault,
} from '../hooks/useFinance'
import { formatMoney } from '../lib/format'
import { willArchiveOnNewBalance } from '../lib/archive'
import { resolveEndDate } from '../lib/revenue'
import { createDefaultAppData, type RevenueConfig } from '../types'
import {
  CycleStartDialog,
  type CycleStartCommit,
} from './CycleStartDialog'

interface RevenueFormProps {
  currency?: string
  compact?: boolean
  onDone?: () => void
}

function defaultEndDate(config: RevenueConfig, today: Date): string {
  const lastDay = resolveEndDate(config, today)
  if (config.endDate && lastDay && lastDay >= today) return config.endDate
  const monthEnd = startOfDay(endOfMonth(today))
  const next = monthEnd > today ? monthEnd : addDays(today, 30)
  return format(next, 'yyyy-MM-dd')
}

export function RevenueForm({
  currency = 'MNT',
  compact,
  onDone,
}: RevenueFormProps) {
  const { data: config } = useRevenue()
  const { data: appData } = useAppData()
  const addRevenue = useAddRevenue()
  const live = appData ?? createDefaultAppData()
  const willArchive = willArchiveOnNewBalance(live)

  const [amount, setAmount] = useState('')
  const [income, setIncome] = useState('')
  const [endDateDraft, setEndDate] = useState('')
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [asking, setAsking] = useState(false)

  const revenue = config ?? live.revenue
  const endDate = endDateDraft || defaultEndDate(revenue, startOfDay(new Date()))
  const parsedAmount = Number(amount)
  const pending = addRevenue.isPending

  async function commitBalance(answers: CycleStartCommit) {
    const num = Number(amount)
    try {
      const saved = await addRevenue.mutateAsync({
        amount: num,
        income: income.trim() ? Number(income) : undefined,
        endDate,
        saveThisMonth: answers.saveThisMonth,
        loan: answers.loan,
      })
      setAmount('')
      setIncome('')
      setAsking(false)
      setOk(
        willArchive
          ? `Шинэ тойрог эхэллээ — ${formatMoney(saved.dailyLimit, currency)}/day`
          : `Хадгаллаа — ${formatMoney(saved.dailyLimit, currency)}/day`,
      )
      onDone?.()
    } catch {
      setError('Одоогийн үлдэгдэл хадгалах боломжгүй боллоо')
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setOk('')
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) {
      setError('Одоогийн үлдэгдлээ оруулна уу')
      return
    }
    if (income.trim() && (!Number.isFinite(Number(income)) || Number(income) < 0)) {
      setError('Гар дээр авах цалингийн дүнг зөв оруулна уу')
      return
    }
    if (!endDate) {
      setError('Эцсийн өдрийг сонгоно уу')
      return
    }
    const today = startOfDay(new Date())
    const lastDay = resolveEndDate({ ...revenue, endDate }, today)
    if (!lastDay || lastDay < today) {
      setError('Өнөөдрийг багтаах дуусах огноо сонгоно уу')
      return
    }
    setAsking(true)
  }

  return (
    <>
      <form
        className={compact ? 'expense-form compact revenue-form' : 'expense-form revenue-form'}
        onSubmit={handleSubmit}
      >
        {!compact && (
          <div className="form-header">
            <h2>Одоогийн үлдэгдэл</h2>
          </div>
        )}

        <div className="form-row amount-row">
          <label htmlFor="rev-amount">Өнөөгийн тэнцвэр ({currency})</label>
          <div className="amount-input-wrap">
            <span className="currency-prefix">
              {currency === 'MNT' ? '₮' : currency === 'USD' ? '$' : currency}
            </span>
            <input
              id="rev-amount"
              type="number"
              inputMode="numeric"
              min="0"
              step="any"
              placeholder="2400000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="form-row">
          <label htmlFor="rev-income">Гэртээ авчрах орлого ({currency}, сонголтгүй)</label>
          <input
            id="rev-income"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={income}
            onChange={(e) => setIncome(e.target.value)}
          />
          <p className="form-hint">Сарын хадгаламжийн төлөвлөгөөнд ашиглана. Энэ мөчлөгийн орлогыг оруулна уу.</p>
        </div>

        <div className="form-row">
          <label htmlFor="rev-end">Дуусах огноо</label>
          <input
            id="rev-end"
            type="date"
            value={endDate}
            min={format(new Date(), 'yyyy-MM-dd')}
            onChange={(e) => setEndDate(e.target.value)}
            required
          />
        </div>

        {willArchive ? (
          <p className="form-hint archive-hint">
            Шинэ тэнцлийг хадгалах нь энэ мөчлөгийг архивчлах болно. Дараа нь танаас хүлээгдэж буй зээлийн талаар асууна. Сүүлчийн алхам дээр үгүй бүх зүйлийг цуцална.
          </p>
        ) : (
          <p className="form-hint">
            Дараа нь танаас хүлээгдэж буй зээлийн талаар асуух болно. Сүүлчийн алхам дээр үгүй бүх зүйлийг цуцлах болно.
          </p>
        )}

        {error && <p className="form-error">{error}</p>}
        {ok && <p className="form-success">{ok}{" "}
          <Link to="/$module/$" params={{ module: "ai", _splat: "savings" }} className="text-link">Энэ мөчлөгийн хэмнэлтийг төлөвлө</Link>
        </p>}

        <div className="form-actions">
          <button type="submit" className="btn primary" disabled={pending}>
            <Banknote size={16} />
            {pending ? 'Хадгалж байна…' : 'Одоогийн үлдэгдэл хадгалах'}
          </button>
        </div>
      </form>

      <CycleStartDialog
        key={asking ? `${parsedAmount}-${endDate}` : 'closed'}
        open={asking}
        amount={Number.isFinite(parsedAmount) ? parsedAmount : 0}
        endDate={endDate}
        currency={currency}
        data={live}
        pending={pending}
        onCancel={() => setAsking(false)}
        onConfirm={(answers) => {
          void commitBalance(answers)
        }}
      />
    </>
  )
}

interface DailyDefaultFormProps {
  currency?: string
  compact?: boolean
  onDone?: () => void
}

export function DailyDefaultForm({
  currency = 'MNT',
  compact,
  onDone,
}: DailyDefaultFormProps) {
  const setDailyDefault = useSetDailyDefault()
  const [amount, setAmount] = useState('')
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setOk('')
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) {
      setError('0-ээс их өдөр тутмын хэмжээг оруулна уу')
      return
    }
    try {
      await setDailyDefault.mutateAsync(num)
      setAmount('')
      setOk(`Өдөр тутмын суурь хэмжээг тохируулна ${formatMoney(num, currency)}/day`)
      onDone?.()
    } catch {
      setError('Өдөр тутмын хэмжээг хадгалах боломжгүй')
    }
  }

  const pending = setDailyDefault.isPending

  return (
    <form
      className={compact ? 'expense-form compact revenue-form' : 'expense-form revenue-form'}
      onSubmit={(e) => void handleSubmit(e)}
    >
      {!compact && (
        <div className="form-header">
          <h2>Өдөр тутмын дутуу хэмжээ</h2>
        </div>
      )}

      <div className="form-row amount-row">
        <label htmlFor="daily-default">Өдөр тутмын хэмжээ ({currency})</label>
        <div className="amount-input-wrap">
          <span className="currency-prefix">
            {currency === 'MNT' ? '₮' : currency === 'USD' ? '$' : currency}
          </span>
          <input
            id="daily-default"
            type="number"
            inputMode="numeric"
            min="0"
            step="any"
            placeholder="50000"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}
      {ok && <p className="form-success">{ok}</p>}

      <div className="form-actions">
        <button type="submit" className="btn primary" disabled={pending}>
          <Coins size={16} />
          {pending ? 'Хадгалж байна…' : 'Өдөр тутмын хэмжээг хэмнэх'}
        </button>
      </div>
    </form>
  )
}
