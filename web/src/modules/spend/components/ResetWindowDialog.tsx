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
      setKeepError('Төлбөрийн өдөр хэр их үлдээхийг оруулна уу')
      return
    }
    if (previewZero && n >= previewZero.cashNow) {
      setKeepError(
        `Зарим зүйлийг үлдээгээрэй ${formatMoney(previewZero.cashNow, currency)} төгсгөл хүртэл хуваахаар`,
      )
      return
    }
    setKeepError('')
    setKeepAnswer(true)
    setStep('confirm')
  }

  const endLabel = format(parseISO(`${preview.endDate}T12:00:00`), "M-'р' 'сарын' d")

  return createPortal(
    <div className="spend-module cycle-dialog-root">
      <button
        type="button"
        className="cycle-dialog-backdrop"
        aria-label="Цуцлах"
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
        <p className="eyebrow">Цонхныг буцаан тогтооно</p>
        <h2 id={titleId}>
          {step === 'keep' ? 'Төлбөрийн өдөр хадгалах' : 'үлдсэнээс сэргээх үү?'}
        </h2>
        <p className="muted cycle-dialog-step">
          {step === 'keep' ? '2-ийн 1' : '2-ийн 2'}
        </p>

        {step === 'keep' && (
          <>
            <div className="cycle-dialog-icon">
              <Wallet size={22} />
            </div>
            <p className="cycle-dialog-question">
              Та{' '}
              <strong>{formatMoney(preview.cashNow, currency)}</strong> Энэ мөчлөгийн дотор үлдсэн. Үнийн цалингийн өдөр зарим хэсгийг хадгалах уу?
            </p>
            {currentKeep > 0 && keepAnswer !== true && (
              <p className="muted">
                Одоогоор эзэмшиж байгаа {formatMoney(currentKeep, currency)} цалингийн өдрийн хадгаламжийн хувьд.
              </p>
            )}
            {keepAnswer === true ? (
              <>
                <label htmlFor="reset-payday-keep">Төлбөрийн өдөр хадгалах</label>
                <input
                  id="reset-payday-keep"
                  type="number"
                  min="0"
                  step="any"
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
                    Өдөр тутмын шинэ хязгаар нь:{' '}
                    <strong>
                      {formatMoney(preview.newDailyLimit, currency)}
                    </strong>
                    / өдөр тутам {endLabel}.
                  </p>
                ) : (
                  <p className="muted">
                    Энэ нь хэзээ ч хуваагдахгүй байх болно. {endLabel}.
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
                    Буцах
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={pending}
                    onClick={continueKeep}
                  >
                    Үргэлжлүүлэх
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
                  Үгүй
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={pending}
                  onClick={answerKeepYes}
                >
                  Тийм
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
              Өнөөдөр цонхны хувьд эхлээрэй. Шинэ өдрийн хязгаарлалт{' '}
              <strong>{formatMoney(preview.newDailyLimit, currency)}</strong>
              / өдөр тутам {endLabel}.
            </p>
            <ul className="cycle-dialog-breakdown">
              <li>
                <span>Одоо бэлэн мөнгө үлдсэн</span>
                <span>{formatMoney(preview.cashNow, currency)}</span>
              </li>
              {preview.newKeep > 0 && (
                <li>
                  <span>Төлбөрийн өдөр хадгалах</span>
                  <span>−{formatMoney(preview.newKeep, currency)}</span>
                </li>
              )}
              <li>
                <span>Бэлэгдэх {pluralDays(preview.daysLeft)}</span>
                <span>{formatMoney(preview.newPot, currency)}</span>
              </li>
              <li className="total">
                <span>Өдөр тутмын шинэ хязгаар</span>
                <span>{formatMoney(preview.newDailyLimit, currency)}/day</span>
              </li>
            </ul>
            <p className="muted">
              Амралтын өдрүүд тодорхой байна
              {preview.recoveryDays > 0
                ? ` (${pluralDays(preview.recoveryDays)} одоо тэмдэглэгдсэн)`
                : ''}
              . Өнгөрсөн зарцуулалт түүхэнд үлддэг боловч үлдэгдэл эсвэл шинэ хязгаартай харьцуулахад тооцогдохгүй. Энэ нь шинэ тойрог эхлүүлэхгүй.
            </p>
            <div className="cycle-dialog-choice">
              <button
                type="button"
                className="btn secondary"
                disabled={pending}
                onClick={onCancel}
              >
                Үгүй
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={pending || preview.newDailyLimit <= 0}
                onClick={() => onConfirm(preview.newKeep)}
              >
                {pending ? 'Санах…' : 'Тийм ээ, сэргээх'}
              </button>
            </div>
            <div className="cycle-dialog-nav">
              <button
                type="button"
                className="btn ghost"
                disabled={pending}
                onClick={() => setStep('keep')}
              >
                Буцах
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
