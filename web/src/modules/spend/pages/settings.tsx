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
import { WishManager } from '../components/WishManager'
import {
  useBudget,
  useClearAllData,
  useCloudSync,
  useExpenses,
  useLoans,
  useRevenue,
  useWishes,
  useSetBudget,
  useSetPaydayKeep,
  useSettings,
  useSyncState,
  useUpdateSettings,
} from '../hooks/useFinance'
import { activeLoans } from '../lib/loans'
import { exportData, importData } from '../lib/storage'
import { formatMoney } from '../lib/format'
import { survivalWithBillHold } from '../lib/bill-hold'
import { latestRevenue } from '../lib/revenue'
import { confidentSpendBuffer, spendingPlanDaily } from '../lib/stats'
import { DEFAULT_CURRENCY, DEFAULT_PAYDAY } from '../types'

const CURRENCIES = ['MNT', 'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'INR', 'CHF']

export function SettingsPage() {
  const { data: budget } = useBudget()
  const { data: settings } = useSettings()
  const { data: revenueConfig } = useRevenue()
  const { data: expenses = [] } = useExpenses()
  const { data: loans = [] } = useLoans()
  const { data: wishes = [] } = useWishes()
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
      setMessage('Enter a valid daily limit')
      return
    }
    void setBudget
      .mutateAsync({
        dailyLimit: n,
        monthlyLimit: budget?.monthlyLimit,
      })
      .then(() => {
        setMessage('Daily limit updated')
        setDailyLimit('')
      })
  }

  function handlePaydayKeep(e: FormEvent) {
    e.preventDefault()
    if (paydayKeepDraft.trim() === '') {
      setMessage('Enter a payday keep amount')
      return
    }
    const n = Number(paydayKeepDraft)
    if (!Number.isFinite(n) || n < 0) {
      setMessage('Enter a valid payday keep amount')
      return
    }
    void setPaydayKeep.mutateAsync(n).then(() => {
      setMessage(
        n > 0
          ? 'Payday keep updated — leftover and recovery now hold that cash back'
          : 'Payday keep cleared',
      )
      setPaydayKeepDraft('')
    })
  }

  function handleCurrency(e: FormEvent) {
    e.preventDefault()
    void updateSettings
      .mutateAsync({ currency })
      .then(() => setMessage('Currency updated'))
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
            ? `Bank SMS sender set to ${next}`
            : 'Bank SMS sender cleared — Refresh balance will pick the latest debit/credit SMS',
        )
      })
  }

  function handleExport() {
    setExportError(false)
    try {
      const blob = new Blob([exportData()], { type: 'application/json' })
      downloadBlob(blob, `spendly-backup-${new Date().toISOString().slice(0, 10)}.json`)
      toast.success('Spending backup download started')
    } catch {
      setExportError(true)
    }
  }

  function handleImport(file: File) {
    const reader = new FileReader()
    reader.onload = () => {
      void importData(String(reader.result)).then((result) => {
        if (result.ok) {
          setMessage('Import saved — reloading')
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
  const survival = survivalWithBillHold(
    revenueConfig ?? { payday: DEFAULT_PAYDAY, entries: [] },
    expenses,
    new Date(),
    subscriptions,
  )
  const resolvedDaily = survival.status === 'active'
    ? Math.max(0, survival.dailySurvival)
    : Math.max(0, budget?.dailyLimit ?? 0)
  const leftoverBuffer = survival.awaitingBalance
    ? null
    : confidentSpendBuffer(survival, expenses, spendingPlanDaily(survival, resolvedDaily))
  const leftover = leftoverBuffer?.amount
  const leftoverDailyPlan =
    leftoverBuffer && leftoverBuffer.dailyPlan > 0
      ? leftoverBuffer.dailyPlan
      : resolvedDaily > 0
        ? resolvedDaily
        : undefined

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Preferences</p>
          <h1>Settings</h1>
        </div>
      </header>

      {message && <div className="toast-inline">{message}</div>}

      <div className="settings-grid">
        <CategorySettings />
        <section className="card">
          <h2>Cloud sync</h2>
          <p className="muted settings-desc">
            Status: <strong>{status}</strong>
            {syncError ? ` — ${syncError}` : ''}
          </p>
          <div className="btn-row" style={{ marginTop: '0.75rem' }}>
            <button
              type="button"
              className="btn secondary"
              disabled={pull.isPending}
              onClick={() => {
                void pull.mutateAsync()
                  .then(() => setMessage('Pulled latest from cloud'))
                  .catch((e: unknown) =>
                    setMessage(e instanceof Error ? e.message : 'Pull failed'),
                  )
              }}
            >
              <CloudDownload size={16} /> Pull from cloud
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={push.isPending}
              onClick={() => {
                void push.mutateAsync()
                  .then(() => setMessage('Pushed local data to cloud'))
                  .catch((e: unknown) =>
                    setMessage(e instanceof Error ? e.message : 'Push failed'),
                  )
              }}
            >
              <CloudUpload size={16} /> Push to cloud
            </button>
          </div>
        </section>

        <section className="card">
          <h2>Current balance / end date</h2>
          <p className="muted settings-desc">
            Saving a new balance asks whether a loan is still pending. The last step shows the final starting balance — No cancels
            everything. Daily spending and leftover reset, wishlist goals
            stay, pending loans are archived, and past expenses move to
            Transactions → Past cycles.
          </p>
          <p className="muted settings-desc">
            {revenueConfig?.endDate ? (
              <>
                End date:{' '}
                <strong>
                  {format(
                    new Date(revenueConfig.endDate + 'T12:00:00'),
                    'MMM d, yyyy',
                  )}
                </strong>
                .
              </>
            ) : (
              <>No end date set yet.</>
            )}
            {latest && (
              <>
                {' '}
                Last balance:{' '}
                <strong>{formatMoney(latest.amount, currentCurrency)}</strong> on{' '}
                {format(new Date(latest.receivedOn + 'T12:00:00'), 'MMM d, yyyy')}.
              </>
            )}
            {revenueConfig?.saveThisMonth && (
              <>
                {' '}
                Saving{' '}
                <strong>{revenueConfig.savePercent ?? 10}%</strong> this cycle.
              </>
            )}
            {(revenueConfig?.paydayKeep ?? 0) > 0 && (
              <>
                {' '}
                Payday keep{' '}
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
                  End date has passed — set a new current balance.
                </span>
              </>
            )}
          </p>
          <RevenueForm currency={currentCurrency} />
        </section>

        <section className="card">
          <h2>Payday keep</h2>
          <p className="muted settings-desc">
            Cash you want still sitting on this account at the end date. Not a
            transfer and not a spend — leftover, survival, and recovery math
            treat it as already spoken for. If you needed 3 zero days to
            recover, locking ₮200,000 can stretch that to 4 or 5.
          </p>
          <p className="muted settings-desc">
            Current:{' '}
            <strong>
              {(revenueConfig?.paydayKeep ?? 0) > 0
                ? formatMoney(revenueConfig?.paydayKeep ?? 0, currentCurrency)
                : 'not set'}
            </strong>
          </p>
          <form className="settings-form" onSubmit={handlePaydayKeep}>
            <label htmlFor="paydayKeep">Keep on payday</label>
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
                Save payday keep
              </button>
              {(revenueConfig?.paydayKeep ?? 0) > 0 && (
                <button
                  type="button"
                  className="btn secondary"
                  disabled={setPaydayKeep.isPending}
                  onClick={() => {
                    void setPaydayKeep.mutateAsync(0).then(() => {
                      setMessage('Payday keep cleared')
                      setPaydayKeepDraft('')
                    })
                  }}
                >
                  Clear
                </button>
              )}
            </div>
          </form>
        </section>

        <section className="card">
          <h2>Refresh balance</h2>
          <p className="muted settings-desc">
            Pings the phone over Pusher so it reads the latest bank SMS and
            rebalances remaining, the daily limit, and recovery days. Keep
            listening must be on. Set the sender if the inbox has more than
            one bank thread — name or number as it appears on the phone
            (e.g. TDB).
          </p>
          <p className="muted settings-desc">
            Current sender:{' '}
            <strong>{settings?.smsSender?.trim() || 'any bank debit/credit SMS'}</strong>
          </p>
          <form className="settings-form" onSubmit={handleSmsSender}>
            <label htmlFor="smsSender">Bank SMS sender</label>
            <input
              id="smsSender"
              type="text"
              placeholder="e.g. TDB"
              value={smsSender}
              onChange={(e) => setSmsSenderDraft(e.target.value)}
            />
            <div className="btn-row">
              <button
                type="submit"
                className="btn primary"
                disabled={updateSettings.isPending}
              >
                Save sender
              </button>
              <RefreshBalanceButton />
            </div>
          </form>
        </section>

        <section className="card">
          <h2>Tracking</h2>
          <p className="muted settings-desc">
            Automatic SMS cycles start with expense tracking off. Turn on Track
            expenses to log new spending. Bank debits and credits still appear
            in Transactions and update your balance. Going over the daily limit
            keeps that cap and warns how many zero-spend days you need. Reset from
            remaining (on Today) starts a new window from today, clears
            recovery days, and sets a fresh daily limit from cash left.
          </p>
          <SpendToggles />
        </section>

        <section className="card">
          <h2>Loans</h2>
          {pendingLoans.length > 0 && (
            <p className="muted settings-desc">
              {pendingLoans.length} pending
            </p>
          )}
          <LoanManager
            loans={loans}
            currency={currentCurrency}
            dailyPace={currentDaily > 0 ? currentDaily : undefined}
            onMessage={setMessage}
          />
        </section>

        <section className="card">
          <h2>Saving for</h2>
          <WishManager
            wishes={wishes}
            currency={currentCurrency}
            paused={pendingLoans.length > 0}
            leftover={leftover}
            dailyPlan={leftoverDailyPlan}
            onMessage={setMessage}
          />
        </section>

        {survival.setupMode !== 'balance' && <section className="card">
          <h2>Default daily amount</h2>
          <p className="muted settings-desc">
            Current:{' '}
            <strong>
              {currentDaily > 0
                ? formatMoney(currentDaily, currentCurrency)
                : 'not set'}
            </strong>
          </p>
          <DailyDefaultForm currency={currentCurrency} />
          <div className="settings-divider" />
          <form className="settings-form" onSubmit={handleBudget}>
            <label htmlFor="dailyLimit">Override daily limit</label>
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
              Save daily limit
            </button>
          </form>
        </section>}

        <section className="card">
          <h2>Currency</h2>
          <form className="settings-form" onSubmit={handleCurrency}>
            <label htmlFor="currency">Currency code</label>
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
              Save currency
            </button>
          </form>
        </section>

        <section className="card">
          <h2>Backup & restore</h2>
          <div className="btn-row">
            <button type="button" className="btn secondary" onClick={handleExport}>
              <Download size={16} /> Export data
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={16} /> Import data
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
          {exportError && <p role="alert" className="text-sm text-destructive">Couldn’t export the spending backup. Try again.</p>}
        </section>

        <section className="card danger-zone">
          <h2>Danger zone</h2>
          <p className="muted settings-desc">
            Wipe expenses, archives, budget, current balance, loans, saving-for
            goals, and settings (local + push empty to cloud). Action logs on
            the Logs page are kept.
          </p>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              if (
                confirm(
                  'Delete all data? This cannot be undone (export first if needed).',
                )
              ) {
                void clearAll.mutateAsync().then(() => {
                  setMessage('All data cleared')
                })
              }
            }}
          >
            <Trash2 size={16} /> Clear all data
          </button>
        </section>
      </div>
    </div>
  )
}
