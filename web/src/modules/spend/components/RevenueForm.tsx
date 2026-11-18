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
import { createDefaultAppData } from '../types'
import {
  CycleStartDialog,
  type CycleStartCommit,
} from './CycleStartDialog'

interface RevenueFormProps {
  currency?: string
  compact?: boolean
  onDone?: () => void
}

function defaultEndDate(existing?: string): string {
  const today = startOfDay(new Date())
  const todayIso = format(today, 'yyyy-MM-dd')
  if (existing && existing >= todayIso) return existing
  const monthEnd = startOfDay(endOfMonth(today))
  if (monthEnd > today) return format(monthEnd, 'yyyy-MM-dd')
  return format(addDays(today, 30), 'yyyy-MM-dd')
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

  const endDate = endDateDraft || defaultEndDate(config?.endDate)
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
          ? `New cycle started — ${formatMoney(saved.dailyLimit, currency)}/day`
          : `Saved — ${formatMoney(saved.dailyLimit, currency)}/day`,
      )
      onDone?.()
    } catch {
      setError('Could not save current balance')
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setOk('')
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter your current balance')
      return
    }
    if (income.trim() && (!Number.isFinite(Number(income)) || Number(income) < 0)) {
      setError('Enter a valid take-home income')
      return
    }
    if (!endDate) {
      setError('Pick an end date')
      return
    }
    if (endDate < format(new Date(), 'yyyy-MM-dd')) {
      setError('End date must be today or later')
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
            <h2>Current balance</h2>
          </div>
        )}

        <div className="form-row amount-row">
          <label htmlFor="rev-amount">Current balance ({currency})</label>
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
          <label htmlFor="rev-income">Take-home income ({currency}, optional)</label>
          <input
            id="rev-income"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={income}
            onChange={(e) => setIncome(e.target.value)}
          />
          <p className="form-hint">Used for your monthly savings plan. Include only income for this cycle.</p>
        </div>

        <div className="form-row">
          <label htmlFor="rev-end">End date</label>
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
            Saving a new balance archives this cycle. Next you&apos;ll be asked
            about any pending loan. No on the last step cancels
            everything.
          </p>
        ) : (
          <p className="form-hint">
            Next you&apos;ll be asked about any pending loan. No on the
            last step cancels everything.
          </p>
        )}

        {error && <p className="form-error">{error}</p>}
        {ok && <p className="form-success">{ok}{" "}
          <Link to="/$module/$" params={{ module: "savings", _splat: "plan" }} className="text-link">Plan this cycle’s savings</Link>
        </p>}

        <div className="form-actions">
          <button type="submit" className="btn primary" disabled={pending}>
            <Banknote size={16} />
            {pending ? 'Saving…' : 'Save current balance'}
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
      setError('Enter a daily amount greater than 0')
      return
    }
    try {
      await setDailyDefault.mutateAsync(num)
      setAmount('')
      setOk(`Default daily amount set to ${formatMoney(num, currency)}/day`)
      onDone?.()
    } catch {
      setError('Could not save daily amount')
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
          <h2>Default daily amount</h2>
        </div>
      )}

      <div className="form-row amount-row">
        <label htmlFor="daily-default">Daily amount ({currency})</label>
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
          {pending ? 'Saving…' : 'Save daily amount'}
        </button>
      </div>
    </form>
  )
}
