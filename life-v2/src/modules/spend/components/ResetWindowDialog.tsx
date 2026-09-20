import { format, parseISO } from 'date-fns'
import { RotateCcw, Wallet } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AppData } from '../types'
import { formatMoney, pluralDays } from '../lib/format'
import { resetWindowPreview } from '../lib/reset-window'

interface ResetWindowDialogProps {
  open: boolean
  data: AppData | null | undefined
  currency: string
  pending?: boolean
  onCancel: () => void
  onConfirm: (paydayKeep: number) => void
}

type Step = 'keep' | 'confirm'

export function ResetWindowDialog({
  open,
  data,
  currency,
  pending,
  onCancel,
  onConfirm,
}: ResetWindowDialogProps) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState<Step>('keep')
  const [keepAnswer, setKeepAnswer] = useState<boolean | null>(null)
  const [keepDraft, setKeepDraft] = useState('')
  const [keepError, setKeepError] = useState('')

  const previewZero = data ? resetWindowPreview(data, 0) : null
  const currentKeep = previewZero?.currentKeep ?? 0
  const parsedKeep =
    keepAnswer === true ? Number(keepDraft.replace(/,/g, '')) : 0
  const keepAmount =
    keepAnswer === true && Number.isFinite(parsedKeep) && parsedKeep > 0
      ? parsedKeep
      : 0
  const preview = data ? resetWindowPreview(data, keepAmount) : null

  useEffect(() => {
    if (!open) return
    setStep('keep')
    setKeepAnswer(null)
    setKeepDraft(currentKeep > 0 ? String(currentKeep) : '')
    setKeepError('')
  }, [open, currentKeep])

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

  if (!open || !data || !preview || typeof document === 'undefined') return null

  function answerKeepNo() {
    setKeepAnswer(false)
    setKeepDraft('')
    setKeepError('')
    setStep('confirm')
  }

  function answerKeepYes() {
    setKeepAnswer(true)
    setKeepError('')
    if (currentKeep > 0 && !keepDraft) setKeepDraft(String(currentKeep))
  }

  function continueKeep() {
    const n = Number(keepDraft.replace(/,/g, ''))
    if (!Number.isFinite(n) || n <= 0) {
      setKeepError('Enter how much to still have on payday')
      return
    }
    if (previewZero && n >= previewZero.cashNow) {
      setKeepError(
        `Leave some of the ${formatMoney(previewZero.cashNow, currency)} to split until the end date`,
      )
      return
    }
    setKeepError('')
    setKeepAnswer(true)
    setStep('confirm')
  }

  const endLabel = format(parseISO(`${preview.endDate}T12:00:00`), 'MMM d')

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
        <p className="eyebrow">Reset window</p>
        <h2 id={titleId}>
          {step === 'keep' ? 'Payday keep' : 'Reset from remaining?'}
        </h2>
        <p className="muted cycle-dialog-step">
          {step === 'keep' ? '1 of 2' : '2 of 2'}
        </p>

        {step === 'keep' && (
          <>
            <div className="cycle-dialog-icon">
              <Wallet size={22} />
            </div>
            <p className="cycle-dialog-question">
              You have{' '}
              <strong>{formatMoney(preview.cashNow, currency)}</strong> left
              in this cycle. Keep some of that for payday?
            </p>
            {currentKeep > 0 && keepAnswer !== true && (
              <p className="muted">
                Currently holding {formatMoney(currentKeep, currency)} as
                payday keep.
              </p>
            )}
            {keepAnswer === true ? (
              <>
                <label htmlFor="reset-payday-keep">Keep on payday</label>
                <input
                  id="reset-payday-keep"
                  type="number"
                  min="0"
                  step="1000"
                  value={keepDraft}
                  onChange={(e) => {
                    setKeepDraft(e.target.value)
                    setKeepError('')
                  }}
                  placeholder="e.g. 200000"
                  autoFocus
                />
                {keepError ? (
                  <p className="form-error">{keepError}</p>
                ) : preview.newDailyLimit > 0 ? (
                  <p className="form-hint">
                    New daily limit would be{' '}
                    <strong>
                      {formatMoney(preview.newDailyLimit, currency)}
                    </strong>
                    /day through {endLabel}.
                  </p>
                ) : (
                  <p className="muted">
                    That would leave nothing to split until {endLabel}.
                  </p>
                )}
                <div className="cycle-dialog-nav">
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={pending}
                    onClick={() => {
                      setKeepAnswer(null)
                      setKeepError('')
                    }}
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={pending}
                    onClick={continueKeep}
                  >
                    Continue
                  </button>
                </div>
              </>
            ) : (
              <div className="cycle-dialog-choice">
                <button
                  type="button"
                  className="btn secondary"
                  disabled={pending}
                  onClick={answerKeepNo}
                >
                  No
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={pending}
                  onClick={answerKeepYes}
                >
                  Yes
                </button>
              </div>
            )}
          </>
        )}

        {step === 'confirm' && (
          <>
            <div className="cycle-dialog-icon">
              <RotateCcw size={22} />
            </div>
            <p className="cycle-dialog-question">
              Start today as the window. New daily limit{' '}
              <strong>{formatMoney(preview.newDailyLimit, currency)}</strong>
              /day through {endLabel}.
            </p>
            <ul className="cycle-dialog-breakdown">
              <li>
                <span>Cash left now</span>
                <span>{formatMoney(preview.cashNow, currency)}</span>
              </li>
              {preview.newKeep > 0 && (
                <li>
                  <span>Payday keep</span>
                  <span>−{formatMoney(preview.newKeep, currency)}</span>
                </li>
              )}
              <li>
                <span>Split over {pluralDays(preview.daysLeft)}</span>
                <span>{formatMoney(preview.newPot, currency)}</span>
              </li>
              <li className="total">
                <span>New daily limit</span>
                <span>{formatMoney(preview.newDailyLimit, currency)}/day</span>
              </li>
            </ul>
            <p className="muted">
              Recovery days clear
              {preview.recoveryDays > 0
                ? ` (${pluralDays(preview.recoveryDays)} flagged now)`
                : ''}
              . Past spend stays in history but will not count against leftover
              or the new limit. This does not start a new cycle.
            </p>
            <div className="cycle-dialog-choice">
              <button
                type="button"
                className="btn secondary"
                disabled={pending}
                onClick={onCancel}
              >
                No
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={pending || preview.newDailyLimit <= 0}
                onClick={() => onConfirm(preview.newKeep)}
              >
                {pending ? 'Resetting…' : 'Yes, reset'}
              </button>
            </div>
            <div className="cycle-dialog-nav">
              <button
                type="button"
                className="btn ghost"
                disabled={pending}
                onClick={() => setStep('keep')}
              >
                Back
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
