import { addDays, format, startOfDay } from 'date-fns'
import { Banknote, HandCoins, Wallet, Zap } from 'lucide-react'
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { copyAccountNumber } from '@/modules/savings/components/account-number'
import {
  getPlannerSnapshot,
  getServerPlannerSnapshot,
  subscribePlanner,
} from '@/modules/savings/lib/planner-store'
import type { AppData } from '../types'
import {
  cycleStartPreview,
  describeArchiveImpact,
  willArchiveOnNewBalance,
} from '../lib/archive'
import { formatMoney } from '../lib/format'
import { adviseLoan, loanTip } from '../lib/loans'
import { hardLimitFromBalance } from '../lib/revenue'
import { LoanFields } from './LoanFields'

export type CycleStartCommit = {
  saveThisMonth: boolean
  paySelfTax: boolean
  loan?: { amount: number; dueDate: string; note?: string }
}

type StepId = 'savings' | 'selftax' | 'loans' | 'confirm'

interface CycleStartDialogProps {
  open: boolean
  amount: number
  endDate: string
  currency: string
  data: AppData
  pending?: boolean
  onCancel: () => void
  onConfirm: (answers: CycleStartCommit) => void
}

export function CycleStartDialog({
  open,
  amount,
  endDate,
  currency,
  data,
  pending,
  onCancel,
  onConfirm,
}: CycleStartDialogProps) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const savingsAccount = useSyncExternalStore(
    subscribePlanner,
    getPlannerSnapshot,
    getServerPlannerSnapshot,
  ).accountNumber
  const [stepIndex, setStepIndex] = useState(0)
  const [sentSavings, setSentSavings] = useState<boolean | null>(null)
  const [sentSelfTax, setSentSelfTax] = useState<boolean | null>(null)
  const [hasLoan, setHasLoan] = useState(false)
  const [loanAmount, setLoanAmount] = useState('')
  const [loanDueDate, setLoanDueDate] = useState('')
  const [loanNote, setLoanNote] = useState('')
  const [loanError, setLoanError] = useState('')

  const accrued = data.selfTax?.accrued ?? 0
  const steps = useMemo<StepId[]>(
    () =>
      accrued > 0
        ? ['savings', 'selftax', 'loans', 'confirm']
        : ['savings', 'loans', 'confirm'],
    [accrued],
  )
  const step = steps[Math.min(stepIndex, steps.length - 1)] ?? 'savings'

  const preview = cycleStartPreview(amount, data, {
    sentSavings: sentSavings === true,
    sentSelfTax: sentSelfTax === true,
  })
  const willArchive = willArchiveOnNewBalance(data)
  const impact = describeArchiveImpact(data)
  const dailyLimit = hardLimitFromBalance(preview.finalBalance, endDate)
  const todayIso = format(startOfDay(new Date()), 'yyyy-MM-dd')
  const resolvedLoanDue =
    loanDueDate || endDate || format(addDays(startOfDay(new Date()), 7), 'yyyy-MM-dd')

  const loanPreview = useMemo(() => {
    if (!hasLoan) return null
    const loanNum = Number(loanAmount)
    if (!Number.isFinite(loanNum) || loanNum <= 0 || !resolvedLoanDue) return null
    return loanTip(
      adviseLoan(
        {
          id: 'preview',
          amount: loanNum,
          dueDate: resolvedLoanDue,
          note: loanNote,
          createdAt: '',
        },
        new Date(),
        { dailyPace: dailyLimit > 0 ? dailyLimit : undefined },
      ),
      currency,
    )
  }, [hasLoan, loanAmount, resolvedLoanDue, loanNote, currency, dailyLimit])

  useEffect(() => {
    if (!open) return
    setStepIndex(0)
    setSentSavings(null)
    setSentSelfTax(null)
    setHasLoan(false)
    setLoanAmount('')
    setLoanDueDate('')
    setLoanNote('')
    setLoanError('')
  }, [open, amount, endDate])

  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    panelRef.current?.focus()
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !pending) onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', onKey)
    }
  }, [open, pending, onCancel])

  if (!open || typeof document === 'undefined') return null

  function parsedLoan():
    | { amount: number; dueDate: string; note?: string }
    | undefined
    | { error: string } {
    if (!hasLoan) return undefined
    const loanNum = Number(loanAmount)
    if (!Number.isFinite(loanNum) || loanNum <= 0) {
      return { error: 'Enter the pending loan amount' }
    }
    if (!resolvedLoanDue) return { error: 'Pick a loan due date' }
    return {
      amount: loanNum,
      dueDate: resolvedLoanDue,
      note: loanNote.trim() || undefined,
    }
  }

  function goNext() {
    setStepIndex((i) => Math.min(i + 1, steps.length - 1))
  }

  function goBack() {
    setLoanError('')
    setStepIndex((i) => Math.max(i - 1, 0))
  }

  function answerSavings(yes: boolean) {
    setSentSavings(yes)
    goNext()
  }

  function answerSelfTax(yes: boolean) {
    setSentSelfTax(yes)
    goNext()
  }

  function answerLoanNo() {
    setHasLoan(false)
    setLoanAmount('')
    setLoanNote('')
    setLoanError('')
    goNext()
  }

  function answerLoanYes() {
    setHasLoan(true)
    setLoanError('')
  }

  function continueLoan() {
    const loan = parsedLoan()
    if (loan && 'error' in loan) {
      setLoanError(loan.error)
      return
    }
    setLoanError('')
    goNext()
  }

  function startCycle() {
    const loan = parsedLoan()
    if (loan && 'error' in loan) {
      setLoanError(loan.error)
      setStepIndex(steps.indexOf('loans'))
      return
    }
    onConfirm({
      saveThisMonth: sentSavings === true,
      paySelfTax: sentSelfTax === true,
      loan,
    })
  }

  const stepLabel = `${stepIndex + 1} of ${steps.length}`

  return createPortal(
    <div className="spend-module cycle-dialog-root">
      <button
        type="button"
        className="cycle-dialog-backdrop"
        aria-label="Cancel"
        disabled={pending}
        onClick={() => {
          if (!pending) onCancel()
        }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="cycle-dialog"
      >
        <p className="eyebrow">New cycle</p>
        <h2 id={titleId}>
          {step === 'savings' && 'Savings'}
          {step === 'selftax' && 'Self-tax'}
          {step === 'loans' && 'Loans'}
          {step === 'confirm' && 'Start this cycle'}
        </h2>
        <p className="muted cycle-dialog-step">{stepLabel}</p>

        {step === 'savings' && (
          <SavingsStep
            percent={preview.savePercent}
            minAmount={preview.saveMinAmount}
            amount={preview.potentialSavings}
            currency={currency}
            accountNumber={savingsAccount}
            disabled={pending}
            onYes={() => answerSavings(true)}
            onNo={() => answerSavings(false)}
          />
        )}

        {step === 'selftax' && (
          <SelfTaxStep
            amount={preview.selfTaxAccrued}
            currency={currency}
            disabled={pending}
            onYes={() => answerSelfTax(true)}
            onNo={() => answerSelfTax(false)}
            onBack={goBack}
          />
        )}

        {step === 'loans' && (
          <LoanStep
            currency={currency}
            hasLoan={hasLoan}
            amount={loanAmount}
            dueDate={resolvedLoanDue}
            note={loanNote}
            minDate={todayIso}
            pendingCount={impact.pendingLoanCount}
            error={loanError}
            tip={loanPreview}
            disabled={pending}
            onYes={answerLoanYes}
            onNo={answerLoanNo}
            onBack={goBack}
            onContinue={continueLoan}
            onAmount={setLoanAmount}
            onDueDate={setLoanDueDate}
            onNote={setLoanNote}
          />
        )}

        {step === 'confirm' && (
          <ConfirmStep
            amount={amount}
            preview={preview}
            dailyLimit={dailyLimit}
            currency={currency}
            willArchive={willArchive}
            impact={impact}
            hasLoan={hasLoan}
            loanAmount={hasLoan ? Number(loanAmount) : 0}
            disabled={pending}
            onBack={goBack}
            onNo={onCancel}
            onYes={startCycle}
          />
        )}
      </div>
    </div>,
    document.body,
  )
}

function YesNo({
  disabled,
  onYes,
  onNo,
  yesLabel = 'Yes',
  noLabel = 'No',
}: {
  disabled?: boolean
  onYes: () => void
  onNo: () => void
  yesLabel?: string
  noLabel?: string
}) {
  return (
    <div className="cycle-dialog-choice">
      <button
        type="button"
        className="btn secondary"
        disabled={disabled}
        onClick={onNo}
      >
        {noLabel}
      </button>
      <button
        type="button"
        className="btn primary"
        disabled={disabled}
        onClick={onYes}
      >
        {yesLabel}
      </button>
    </div>
  )
}

function BackRow({
  disabled,
  onBack,
  children,
}: {
  disabled?: boolean
  onBack: () => void
  children?: ReactNode
}) {
  return (
    <div className="cycle-dialog-nav">
      <button
        type="button"
        className="btn ghost"
        disabled={disabled}
        onClick={onBack}
      >
        Back
      </button>
      {children}
    </div>
  )
}

function SavingsStep({
  percent,
  minAmount,
  amount,
  currency,
  accountNumber,
  disabled,
  onYes,
  onNo,
}: {
  percent: number
  minAmount: number
  amount: number
  currency: string
  accountNumber?: string
  disabled?: boolean
  onYes: () => void
  onNo: () => void
}) {
  const belowMin = minAmount > 0 && amount < minAmount
  const atMin = minAmount > 0 && amount === minAmount
  return (
    <>
      <div className="cycle-dialog-icon">
        <Banknote size={22} />
      </div>
      <p className="cycle-dialog-question">
        Subtract savings from the balance you typed? It&apos;s{' '}
        <strong>{formatMoney(amount, currency)}</strong>
      </p>
      <p className="muted">
        {belowMin
          ? `Yes deducts the whole balance — below the ${formatMoney(minAmount, currency)} national-savings minimum.`
          : atMin
            ? `Yes deducts the ${formatMoney(minAmount, currency)} national-savings minimum (${percent}% would be less) and logs the transfer.`
            : `Yes deducts ${percent}% (minimum ${formatMoney(minAmount, currency)}) from this starting balance and logs the transfer.`}{' '}
        If you already sent it and typed what&apos;s left in the bank, tap No.
      </p>
      <CycleAccountCopy accountNumber={accountNumber ?? ''} />
      <YesNo disabled={disabled} onYes={onYes} onNo={onNo} />
    </>
  )
}

function CycleAccountCopy({ accountNumber }: { accountNumber: string }) {
  const [copied, setCopied] = useState(false)
  const value = accountNumber.trim()
  if (!value) return null
  return (
    <div className="cycle-dialog-account">
      <div>
        <p className="muted">TDBM account</p>
        <code>{value}</code>
      </div>
      <button
        type="button"
        className="btn secondary"
        onClick={() => {
          void copyAccountNumber(value).then((ok) => {
            if (!ok) return
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1600)
          })
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}

function SelfTaxStep({
  amount,
  currency,
  disabled,
  onYes,
  onNo,
  onBack,
}: {
  amount: number
  currency: string
  disabled?: boolean
  onYes: () => void
  onNo: () => void
  onBack: () => void
}) {
  return (
    <>
      <div className="cycle-dialog-icon">
        <Zap size={22} />
      </div>
      <p className="cycle-dialog-question">
        Subtract self-tax from the balance you typed? It&apos;s{' '}
        <strong>{formatMoney(amount, currency)}</strong>
      </p>
      <p className="muted">
        Yes deducts that from the new balance and clears the pot. If you
        already sent it and typed the leftover bank balance, tap No — then
        zero the pot on Expenses.
      </p>
      <YesNo disabled={disabled} onYes={onYes} onNo={onNo} />
      <BackRow disabled={disabled} onBack={onBack} />
    </>
  )
}

function LoanStep({
  currency,
  hasLoan,
  amount,
  dueDate,
  note,
  minDate,
  pendingCount,
  error,
  tip,
  disabled,
  onYes,
  onNo,
  onBack,
  onContinue,
  onAmount,
  onDueDate,
  onNote,
}: {
  currency: string
  hasLoan: boolean
  amount: string
  dueDate: string
  note: string
  minDate: string
  pendingCount: number
  error: string
  tip: string | null
  disabled?: boolean
  onYes: () => void
  onNo: () => void
  onBack: () => void
  onContinue: () => void
  onAmount: (value: string) => void
  onDueDate: (value: string) => void
  onNote: (value: string) => void
}) {
  return (
    <>
      <div className="cycle-dialog-icon">
        <HandCoins size={22} />
      </div>
      <p className="cycle-dialog-question">Do you have loans pending?</p>
      {pendingCount > 0 && (
        <p className="muted">
          {pendingCount} pending from the last cycle{' '}
          {pendingCount === 1 ? 'is' : 'are'} archived — add again if still
          due.
        </p>
      )}
      {!hasLoan ? (
        <>
          <YesNo disabled={disabled} onYes={onYes} onNo={onNo} />
          <BackRow disabled={disabled} onBack={onBack} />
        </>
      ) : (
        <>
          <LoanFields
            idPrefix="cycle-loan"
            currency={currency}
            amount={amount}
            dueDate={dueDate}
            note={note}
            onAmount={onAmount}
            onDueDate={onDueDate}
            onNote={onNote}
            minDate={minDate}
          />
          {tip && <p className="form-hint">{tip}</p>}
          {error && <p className="form-error">{error}</p>}
          <BackRow disabled={disabled} onBack={onBack}>
            <button
              type="button"
              className="btn ghost"
              disabled={disabled}
              onClick={onNo}
            >
              No loan
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={disabled}
              onClick={onContinue}
            >
              Continue
            </button>
          </BackRow>
        </>
      )}
    </>
  )
}

function ConfirmStep({
  amount,
  preview,
  dailyLimit,
  currency,
  willArchive,
  impact,
  hasLoan,
  loanAmount,
  disabled,
  onBack,
  onNo,
  onYes,
}: {
  amount: number
  preview: ReturnType<typeof cycleStartPreview>
  dailyLimit: number
  currency: string
  willArchive: boolean
  impact: ReturnType<typeof describeArchiveImpact>
  hasLoan: boolean
  loanAmount: number
  disabled?: boolean
  onBack: () => void
  onNo: () => void
  onYes: () => void
}) {
  return (
    <>
      <div className="cycle-dialog-icon">
        <Wallet size={22} />
      </div>
      <p className="cycle-dialog-question">
        Your final balance to start this cycle —{' '}
        <strong>{formatMoney(preview.finalBalance, currency)}</strong>. Start
        the cycle?
      </p>
      <ul className="cycle-dialog-breakdown">
        <li>
          <span>Entered</span>
          <span>{formatMoney(amount, currency)}</span>
        </li>
        {preview.savingsAmount > 0 && (
          <li>
            <span>
              Savings{' '}
              {preview.saveMinAmount > 0 &&
              preview.savingsAmount <= preview.saveMinAmount
                ? `${formatMoney(preview.saveMinAmount, currency)} min`
                : `${preview.savePercent}%`}
            </span>
            <span>−{formatMoney(preview.savingsAmount, currency)}</span>
          </li>
        )}
        {preview.selfTaxAmount > 0 && (
          <li>
            <span>Self-tax</span>
            <span>−{formatMoney(preview.selfTaxAmount, currency)}</span>
          </li>
        )}
        <li className="total">
          <span>Start with</span>
          <span>{formatMoney(preview.finalBalance, currency)}</span>
        </li>
      </ul>
      {dailyLimit > 0 && (
        <p className="form-hint">
          Hard daily limit:{' '}
          <strong>{formatMoney(dailyLimit, currency)}</strong>/day
        </p>
      )}
      {hasLoan && loanAmount > 0 && (
        <p className="muted">
          Pending loan reminder: {formatMoney(loanAmount, currency)} (not
          deducted).
        </p>
      )}
      {willArchive && (
        <p className="muted">
          This archives the current cycle
          {impact.expenseCount > 0
            ? ` (${impact.expenseCount} expense${impact.expenseCount === 1 ? '' : 's'} → Past cycles)`
            : ''}
          . Daily spending and leftover reset.
        </p>
      )}
      <p className="muted">No cancels the whole process — nothing is saved.</p>
      <YesNo
        disabled={disabled}
        onYes={onYes}
        onNo={onNo}
        yesLabel={disabled ? 'Starting…' : 'Yes'}
        noLabel="No"
      />
      <BackRow disabled={disabled} onBack={onBack} />
    </>
  )
}
