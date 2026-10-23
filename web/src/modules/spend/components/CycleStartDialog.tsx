import { addDays, format, startOfDay } from 'date-fns'
import { HandCoins, Wallet } from 'lucide-react'
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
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

type StepId = 'loans' | 'confirm'
const steps: StepId[] = ['loans', 'confirm']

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
  const [stepIndex, setStepIndex] = useState(0)
  const [hasLoan, setHasLoan] = useState(false)
  const [loanAmount, setLoanAmount] = useState('')
  const [loanDueDate, setLoanDueDate] = useState('')
  const [loanNote, setLoanNote] = useState('')
  const [loanError, setLoanError] = useState('')

  const step = steps[Math.min(stepIndex, steps.length - 1)] ?? 'loans'
  const preview = cycleStartPreview(amount, data, { sentSavings: false, sentSelfTax: false })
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
      saveThisMonth: false,
      paySelfTax: false,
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
          {step === 'loans' && 'Loans'}
          {step === 'confirm' && 'Start this cycle'}
        </h2>
        <p className="muted cycle-dialog-step">{stepLabel}</p>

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
            <span>Savings {preview.savePercent}%</span>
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
          Survive on:{' '}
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
