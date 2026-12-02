import { Link } from '@tanstack/react-router'
import {
  ArrowDownLeft, ArrowDownRight, ArrowRight, ArrowUpRight, ChevronDown,
  CircleCheck, Clock3, History, Repeat2, Wallet,
} from 'lucide-react'
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAppData } from '../hooks/useFinance'
import {
  betSummary, betSummaryForPeriod, betWithdrawalCandidates, betWorkflow, linkBetWithdrawal,
  recordBetOutcome, requestBetWithdrawal, startNextBet,
  type BetPeriod,
} from '../lib/bets'
import { formatMoney } from '../lib/format'
import { updateAppData } from '../lib/storage'
import type { AppData, BankTransaction, Expense } from '../types'
import { BetPauseLink } from './pause'
import './betting.css'

type Workflow = NonNullable<ReturnType<typeof betWorkflow>>
type Session = Workflow['sessions'][number]
type Money = (amount: number) => string

const phases = {
  outcome: 'Үр дүн хүлээж байна',
  decision: 'Дараагийн алхам',
  withdrawal: 'Орлого тулгах',
} as const

const outcomes = { pending: 'Хүлээгдэж байна', won: 'Хожсон', lost: 'Хожигдсон' } as const

const periods = {
  week: 'Энэ 7 хоног',
  month: 'Энэ сар',
  year: 'Энэ жил',
  all: 'Бүх цаг үе',
} satisfies Record<BetPeriod, string>
const periodOptions = Object.entries(periods)

function DateLabel({ date }: { date: string }) {
  const [year, month, day] = date.split('-')
  return <time dateTime={date}>{year}.{month}.{day}</time>
}

function SessionRows({ sessions, money, start = 1 }: { sessions: Session[]; money: Money; start?: number }) {
  return (
    <ol className="betting-rounds" start={start}>
      {sessions.map((session, index) => (
        <li key={session.id}>
          <span>Бооцоо {index + start}<small>{money(session.stake)} тавьсан</small></span>
          <span className="betting-round-result" data-outcome={session.status}>
            {outcomes[session.status]}
            {session.payout !== undefined && session.status === 'won' && <strong>{money(session.payout)}</strong>}
          </span>
        </li>
      ))}
    </ol>
  )
}

function AmountForm({
  label, hint, submitLabel, amount, maximum, placeholder, busy, onCancel, onSubmit,
}: {
  label: string
  hint: string
  submitLabel: string
  amount?: number
  maximum?: number
  placeholder?: string
  busy: boolean
  onCancel: () => void
  onSubmit: (amount: number) => void
}) {
  const id = useId()
  const [value, setValue] = useState(amount === undefined ? '' : String(amount))
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSubmit(Number(value))
  }
  return (
    <form className="betting-form" onSubmit={submit}>
      <div className="betting-field">
        <Label htmlFor={id}>{label}</Label>
        <Input id={id} aria-describedby={id + '-hint'} type="number" inputMode="decimal" min="0.01"
          max={maximum} step="0.01" required autoFocus value={value} placeholder={placeholder}
          onChange={(event) => setValue(event.target.value)} disabled={busy} />
        <p id={id + '-hint'}>{hint}</p>
      </div>
      <div className="betting-actions">
        <Button type="submit" size="lg" disabled={busy}>{submitLabel}</Button>
        <Button type="button" variant="ghost" size="lg" disabled={busy} onClick={onCancel}>Буцах</Button>
      </div>
    </form>
  )
}

function WithdrawalMatch({ candidates, money, busy, onConfirm }: {
  candidates: BankTransaction[]
  money: Money
  busy: boolean
  onConfirm: (transaction: BankTransaction) => void
}) {
  const [selectedId, setSelectedId] = useState<string>()
  const [choosing, setChoosing] = useState(false)
  const choicesId = useId()
  const choicesButton = useRef<HTMLButtonElement>(null)
  const selected = candidates.find((row) => row.id === selectedId) ?? candidates[0]

  if (!selected) {
    return (
      <div className="betting-waiting" role="status">
        <Clock3 size={18} aria-hidden="true" />
        <p>Одоогоор тулгах орлого алга. Банкны орлого бүртгэгдэхэд энд харагдана.</p>
      </div>
    )
  }
  return (
    <>
      <div className="betting-receipt">
        <ArrowDownLeft size={20} aria-hidden="true" />
        <div><strong>{selected.note || 'Банкны орлого'}</strong><small><DateLabel date={selected.date} /></small></div>
        <strong className="betting-amount">+{money(selected.amount)}</strong>
      </div>
      <div className="betting-actions">
        <Button type="button" size="lg" disabled={busy} onClick={() => onConfirm(selected)}>
          <CircleCheck aria-hidden="true" /> Тийм, энэ орлого мөн
        </Button>
        {candidates.length > 1 && (
          <Button ref={choicesButton} type="button" variant="outline" size="lg"
            aria-controls={choosing ? choicesId : undefined} aria-expanded={choosing}
            disabled={busy} onClick={() => setChoosing(!choosing)}>
            Өөр орлого сонгох <ChevronDown aria-hidden="true" />
          </Button>
        )}
      </div>
      {choosing && candidates.length > 1 && (
        <ul className="betting-receipt-options" id={choicesId} aria-label="Сүүлийн орлогууд">
          {candidates.filter((row) => row.id !== selected.id).map((row) => (
            <li key={row.id}>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => {
                setSelectedId(row.id)
                setChoosing(false)
                choicesButton.current?.focus()
              }}>
                <span>{row.note || 'Банкны орлого'}<small><DateLabel date={row.date} /></small></span>
                <strong className="betting-amount">+{money(row.amount)}</strong>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function ActiveBet({ data, expense, workflow, money }: {
  data: AppData
  expense: Expense
  workflow: Workflow & { phase: keyof typeof phases }
  money: Money
}) {
  const [formOpen, setFormOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const headingId = useId()
  const { phase, sessions, available } = workflow
  const session = sessions[sessions.length - 1]

  async function save(change: (current: AppData) => AppData, message?: string) {
    setBusy(true)
    setError('')
    try {
      await updateAppData(change)
      if (message) toast.success(message)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Өөрчлөлтийг хадгалж чадсангүй.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className="betting-active-card" aria-labelledby={headingId} aria-busy={busy}>
      <header className="betting-card-header">
        <div className="betting-card-context">
          <span className="betting-card-icon"><Wallet size={18} aria-hidden="true" /></span>
          <div>
            <h3 id={headingId}>{expense.note || 'Бооцооны гүйлгээ'}</h3>
            <p><DateLabel date={expense.date} /> · Бооцоо {sessions.length}</p>
          </div>
        </div>
        <span className="betting-phase" data-phase={phase}><Clock3 size={13} aria-hidden="true" />{phases[phase]}</span>
      </header>

      <div className="betting-card-body">
        {phase === 'outcome' && (
          <>
            <div className="betting-question">
              <h4>Энэ бооцоо хожсон уу?</h4>
              <p>Тавьсан дүн <strong>{money(session.stake)}</strong></p>
            </div>
            {formOpen ? (
              <AmountForm label="Нийт буцаан авсан дүн" hint="Анх тавьсан дүнг оруулаад, бооцооны дансанд буцаж орсон нийт мөнгийг бичнэ үү."
                placeholder={sessions.length === 1 ? String(Math.round(session.stake * (expense.bet?.odds ?? 1) * 100) / 100) : undefined}
                submitLabel="Дүнг батлах" busy={busy} onCancel={() => { setFormOpen(false); setError('') }}
                onSubmit={(payout) => { void save((current) => recordBetOutcome(current, expense.id, session.id, 'won', payout)) }} />
            ) : (
              <div className="betting-actions">
                <Button type="button" size="lg" disabled={busy} onClick={() => { setFormOpen(true); setError('') }}>
                  <ArrowUpRight aria-hidden="true" /> Хожсон
                </Button>
                <Button type="button" variant="outline" size="lg" disabled={busy}
                  onClick={() => { void save((current) => recordBetOutcome(current, expense.id, session.id, 'lost'), 'Хожигдлыг бүртгэлээ.') }}>
                  <ArrowDownRight aria-hidden="true" /> Хожигдсон
                </Button>
              </div>
            )}
          </>
        )}

        {phase === 'decision' && (
          <>
            <div className="betting-question">
              <h4>Дахин бооцоо тавьсан уу?</h4>
              <p>Бооцооны дансны үлдэгдэл <strong>{money(available)}</strong></p>
            </div>
            {formOpen ? (
              <AmountForm label="Дараагийн бооцооны дүн" hint="Үлдэгдлээс дахин тавьсан мөнгөө оруулна уу."
                amount={available} maximum={available} submitLabel="Бооцоо бүртгэх" busy={busy}
                onCancel={() => { setFormOpen(false); setError('') }}
                onSubmit={(stake) => { void save((current) => startNextBet(current, expense.id, session.id, stake)) }} />
            ) : (
              <div className="betting-actions">
                <Button type="button" size="lg" disabled={busy}
                  onClick={() => { void save((current) => requestBetWithdrawal(current, expense.id, session.id)) }}>
                  <ArrowDownLeft aria-hidden="true" /> Мөнгөө татсан
                </Button>
                <Button type="button" variant="outline" size="lg" disabled={busy} onClick={() => { setFormOpen(true); setError('') }}>
                  <Repeat2 aria-hidden="true" /> Тийм, дахин тавьсан
                </Button>
              </div>
            )}
          </>
        )}

        {phase === 'withdrawal' && (
          <>
            <div className="betting-question">
              <h4>Энэ орлого бооцооны мөнгө мөн үү?</h4>
              <p>Татахаар бүртгэсэн дүн <strong>{money(available)}</strong></p>
            </div>
            <WithdrawalMatch candidates={betWithdrawalCandidates(data, expense)} money={money} busy={busy}
              onConfirm={(row) => { void save((current) => linkBetWithdrawal(current, expense.id, row.id), 'Орлогыг тулгаж, бүртгэлийг хаалаа.') }} />
          </>
        )}

        {error && <p className="betting-error" role="alert">{error}</p>}
      </div>
      {sessions.length > 1 && (
        <details className="betting-card-rounds">
          <summary>Өмнөх бооцоо <ChevronDown size={15} aria-hidden="true" /></summary>
          <SessionRows sessions={sessions.slice(0, -1)} money={money} />
        </details>
      )}
    </article>
  )
}

function HistoryEntry({ expense, workflow, receipt, money }: {
  expense: Expense
  workflow: Workflow
  receipt?: BankTransaction
  money: Money
}) {
  const last = workflow.sessions[workflow.sessions.length - 1]
  const showLoss = !receipt && last.status === 'lost'
  const headline = showLoss
    ? (-last.stake).toLocaleString('en-US', { maximumFractionDigits: 2 })
    : receipt ? money(receipt.amount) : outcomes[last.status]

  return (
    <details className="betting-history-item">
      <summary>
        <span className="betting-history-icon">
          {receipt ? <CircleCheck size={16} aria-hidden="true" /> : <History size={16} aria-hidden="true" />}
        </span>
        <span className="betting-history-title">
          <strong>{expense.note || 'Бооцооны гүйлгээ'}</strong>
          <small><DateLabel date={expense.date} /> · {workflow.sessions.length} бооцоо</small>
        </span>
        <span className="betting-history-status" data-outcome={showLoss ? 'lost' : undefined}>{headline}</span>
        <ChevronDown size={15} aria-hidden="true" className="betting-history-chevron" />
      </summary>
      {!expense.bet?.workflow && last.status === 'won' && (
        <p className="betting-history-estimate">Өмнөх бүртгэлийн буцаалтыг коэффициентоор тооцсон.</p>
      )}
      <SessionRows sessions={workflow.sessions} money={money} />
      {receipt && (
        <p className="betting-history-receipt">
          <CircleCheck size={15} aria-hidden="true" />
          Тулгасан орлого +{money(receipt.amount)} · <DateLabel date={receipt.date} />
        </p>
      )}
    </details>
  )
}

function BettingMetrics({ stats, money }: { stats: ReturnType<typeof betSummary>; money: Money }) {
  const more = [
    { label: 'Хүлээгдэж буй бооцооны дүн', value: money(stats.atRisk) },
    { label: 'Хожсон бооцооны буцаалт', value: money(stats.expectedReturns) },
    { label: 'Хожлын ашиг', value: money(stats.profit) },
    { label: 'Хожигдсон дүн', value: money(stats.losses) },
  ]
  return (
    <>
      <dl className="betting-metrics">
        <div className="betting-net">
          <dt>Цэвэр үр дүн</dt>
          <dd data-sign={Math.sign(stats.net)}>{stats.net > 0 ? '+' : ''}{money(stats.net)}</dd>
        </div>
        <div>
          <dt>Нийт тавьсан дүн</dt>
          <dd>{money(stats.staked)}<small>Дахин тавьсан дүнг багтаасан</small></dd>
        </div>
        <div>
          <dt>Хожил / Хожигдол</dt>
          <dd>{stats.wins} <span>/</span> {stats.lossesCount}
            {stats.winRate !== null && <small>{stats.winRate.toFixed(1)}% хожил</small>}
          </dd>
        </div>
      </dl>
      <details className="betting-summary-details">
        <summary>Дэлгэрэнгүй дүн <ChevronDown size={15} aria-hidden="true" /></summary>
        <dl>
          {more.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </details>
    </>
  )
}

function BettingSummary({ data, total, money }: { data: AppData; total: ReturnType<typeof betSummary>; money: Money }) {
  const [period, setPeriod] = useState<BetPeriod>('all')
  const stats = period === 'all' ? total : betSummaryForPeriod(data, period)
  return (
    <section className="betting-section" aria-labelledby="betting-stats-heading">
      <header className="betting-section-heading"><h2 id="betting-stats-heading">Статистик</h2></header>
      <Tabs className="betting-summary" value={period} onValueChange={(value) => setPeriod(value as BetPeriod)}>
        <TabsList className="betting-periods" aria-label="Бооцооны статистикийн хугацаа">
          {periodOptions.map(([value, label]) => (
            <TabsTrigger key={value} value={value} data-variant="period">{label}</TabsTrigger>
          ))}
        </TabsList>
        {periodOptions.map(([value]) => (
          <TabsContent key={value} className="betting-stats-panel" value={value}>
            {value === period && (stats.bets.length > 0 ? <BettingMetrics stats={stats} money={money} /> : (
              <p className="betting-stats-empty">Энэ хугацаанд бооцоо бүртгэгдээгүй.</p>
            ))}
          </TabsContent>
        ))}
      </Tabs>
    </section>
  )
}

export function BettingPage() {
  const { data } = useAppData()
  const stats = useMemo(() => betSummary(data), [data])
  const entries = useMemo(() => stats.bets.flatMap((expense) => {
    const workflow = betWorkflow(expense)
    return workflow ? [{ expense, workflow }] : []
  }).sort((a, b) => (b.expense.bet?.updatedAt ?? b.expense.createdAt)
    .localeCompare(a.expense.bet?.updatedAt ?? a.expense.createdAt)), [stats.bets])
  const receipts = useMemo(() => new Map(data.bankTransactions?.map((row) => [row.id, row])), [data.bankTransactions])
  const money = (amount: number) => formatMoney(amount, data.settings.currency, { precise: true })
  const active = entries.filter(({ workflow }) => workflow.phase !== 'concluded')
  const history = entries.filter(({ workflow }) => workflow.phase === 'concluded')

  return (
    <div className="page betting-page">
      <header className="page-header">
        <div>
          <h1>Бооцоо</h1>
          <p className="v2-page-description">Бооцооны үр дүн, мөнгө таталтаа нэг дор бүртгээрэй.</p>
        </div>
        <div className="page-header-actions">
          <BetPauseLink />
          <Button asChild variant="outline" size="lg">
            <Link to="/$module/$" params={{ module: 'spend', _splat: 'transactions' }}>
              Гүйлгээ харах <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </header>

      <div className="betting-columns">
        <section className="betting-section" aria-labelledby="betting-active-heading">
          <header className="betting-section-heading">
            <h2 id="betting-active-heading">Үргэлжилж буй</h2>
            {active.length > 0 && <span>{active.length}</span>}
          </header>
          {active.map(({ expense, workflow }) => workflow.phase !== 'concluded' && (
            <ActiveBet key={expense.id + ':' + workflow.phase + ':' + workflow.sessions.length}
              data={data} expense={expense} workflow={{ ...workflow, phase: workflow.phase }} money={money} />
          ))}
          {active.length === 0 && (
            <div className="betting-empty">
              <CircleCheck size={22} aria-hidden="true" />
              <div>
                <h3>Үргэлжилж буй бооцоо алга</h3>
                {history.length === 0 && <p>Бооцоонд төлсөн зарлагаа Гүйлгээ хэсгээс бооцоо гэж тэмдэглээрэй.</p>}
              </div>
            </div>
          )}
        </section>

        <div className="betting-sidebar">
          <BettingSummary data={data} total={stats} money={money} />
          <section className="betting-section" aria-labelledby="betting-history-heading">
            <header className="betting-section-heading"><h2 id="betting-history-heading">Түүх</h2></header>
            {history.length > 0 ? (
              <div className="betting-history">
                {history.map(({ expense, workflow }) => <HistoryEntry key={expense.id} expense={expense} workflow={workflow}
                  receipt={workflow.withdrawalTransactionId ? receipts.get(workflow.withdrawalTransactionId) : undefined} money={money} />)}
              </div>
            ) : <p className="betting-history-empty">Дууссан бүртгэл энд харагдана.</p>}
          </section>
        </div>
      </div>
    </div>
  )
}
