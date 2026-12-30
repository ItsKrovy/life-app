import { useId, useState, type FormEvent } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatMoney } from '../lib/format'
import { isRefundedExpense, usesDifferentSource, type Expense } from '../types'

export function RefundDialog({ expense, currency, pending, onClose, onSave, onUndo }: {
  expense: Expense
  currency: string
  pending: boolean
  onClose: () => void
  onSave: (amount: number) => Promise<void>
  onUndo: () => Promise<void>
}) {
  const inputId = useId()
  const [draft, setDraft] = useState(() => String(expense.refundAmount ?? expense.amount))
  const [error, setError] = useState('')
  const refunded = isRefundedExpense(expense)
  const external = usesDifferentSource(expense)
  const credited = expense.refundAmount ?? 0
  const amount = Number(draft.replace(/,/g, '').trim())
  const valid = Number.isFinite(amount) && Math.round(amount * 100) > 0
  const delta = valid ? Math.round((amount - credited) * 100) / 100 : 0

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid) { setError('Тэгээс их дүн оруулна уу.'); return }
    setError('')
    try { await onSave(amount); onClose() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Буцаан төлбөрийг бүртгэж чадаагүй. Дахин туршаарай.') }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose() }}>
      <DialogContent className="spend-module expense-dialog refund-dialog" onEscapeKeyDown={(event) => { if (pending) event.preventDefault() }}>
        <DialogHeader>
          <DialogTitle>{refunded ? 'Буцаан төлбөр засах' : 'Буцаан төлбөр бүртгэх'}</DialogTitle>
          <DialogDescription>
            {expense.note || 'Худалдан авах'} · Анх төлсөн {formatMoney(expense.amount, currency)}. Буцаан авсан дүнгээ оруулна уу.
            {external ? ' Өөр эх үүсвэрээс төлсөн тул дансны үлдэгдэл өөрчлөгдөхгүй.' : ' Буцаан авсан дүнг үлдэгдэлд нэмнэ.'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => { void submit(event) }} noValidate>
          <label htmlFor={inputId}>Буцаан авсан дүн ({currency})</label>
          <input id={inputId} type="text" inputMode="decimal" autoFocus autoComplete="off"
            value={draft} disabled={pending} aria-invalid={Boolean(error)}
            aria-describedby={error ? `${inputId}-error` : `${inputId}-hint`}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => { setDraft(event.target.value); setError('') }} />
          <p className="form-hint" id={`${inputId}-hint`}>
            {!valid ? 'Буцаан авсан дүнгээ оруулна уу.'
              : external ? 'Буцаалтыг зөвхөн түүхэнд бүртгэнэ.'
              : delta > 0 ? `Үлдэгдэлд ${formatMoney(delta, currency)} нэмнэ.`
              : delta < 0 ? `Үлдэгдлээс ${formatMoney(-delta, currency)} хасна.`
              : 'Энэ дүнг үлдэгдэлд аль хэдийн нэмсэн.'}
            {' '}Анхны төлбөрийг түүхэнд хадгалж, нийт зарлагаас хасна.
          </p>
          {refunded && !external && expense.refundAmount == null && (
            <p className="form-hint">Энэ буцаалтын дүнг өмнө нь бүртгээгүй байна. Дансны үлдэгдэлд хараахан ороогүй бол дүнг оруулна уу.</p>
          )}
          {error && <p id={`${inputId}-error`} className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="btn ghost" disabled={pending} onClick={onClose}>Цуцлах</button>
            <button type="submit" className="btn primary" disabled={pending}>{pending ? 'Хадгалж байна…' : credited > 0 ? 'Буцаан төлбөрийг хадгалах' : 'Буцаан төлбөр нэмэх'}</button>
          </div>
          {refunded && (
            <div className="refund-undo">
              <p className="form-hint">Буцаалтыг цуцалбал анхны төлбөрийг нийт зарлагад дахин оруулна.{!external && credited > 0 ? ` Үлдэгдлээс ${formatMoney(credited, currency)} хасна.` : ''}</p>
              <button type="button" className="btn danger" disabled={pending} onClick={() => {
                setError('')
                void onUndo().then(onClose).catch(() => setError('Буцаан төлбөрийг цуцалж чадахгүй байна. Дахин туршаарай.'))
              }}>Буцаах</button>
            </div>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
