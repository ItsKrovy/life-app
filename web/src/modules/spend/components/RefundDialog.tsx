import { useId, useState, type FormEvent } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { formatMoney } from '../lib/format'
import { isRefundedExpense, type Expense } from '../types'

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
  const credited = expense.refundAmount ?? 0
  const amount = Number(draft.replace(/,/g, '').trim())
  const valid = Number.isFinite(amount) && Math.round(amount * 100) > 0
  const delta = valid ? Math.round((amount - credited) * 100) / 100 : 0

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid) { setError('Зуунаас их буцаан төлбөрийн хэмжээг оруулна уу.'); return }
    setError('')
    try { await onSave(amount); onClose() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Буцаан төлбөрийг бүртгэж чадаагүй. Дахин туршаарай.') }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose() }}>
      <DialogContent className="spend-module expense-dialog refund-dialog" onEscapeKeyDown={(event) => { if (pending) event.preventDefault() }}>
        <DialogHeader>
          <DialogTitle>{refunded ? 'Саналах буцалт' : 'Рекордын буцалт'}</DialogTitle>
          <DialogDescription>
            {expense.note || 'Худалдан авах'} · Анх төлсөн {formatMoney(expense.amount, currency)}. Та үнэндээ хэр их авсан эсэхийг оруулна уу. Энэ нь таны зарцуулалтын тэнцвэрт шууд нэмэх болно.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => { void submit(event) }} noValidate>
          <label htmlFor={inputId}>Төгссөн хэмжээ ({currency})</label>
          <input id={inputId} type="text" inputMode="decimal" autoFocus autoComplete="off"
            value={draft} disabled={pending} aria-invalid={Boolean(error)}
            aria-describedby={error ? `${inputId}-error` : `${inputId}-hint`}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => { setDraft(event.target.value); setError('') }} />
          <p className="form-hint" id={`${inputId}-hint`}>
            {valid ? delta > 0 ? `Нэмэлтүүлэг ${formatMoney(delta, currency)} тэнцвэрт байдал руу.`
              : delta < 0 ? `Ачиж байна ${formatMoney(-delta, currency)} өмнө бүртгэгдсэн буцалтгүй төлбөрөөс.`
                : 'Энэ хэмжээ аль хэдийн таны үлдэгдэлд багтсан байна.' : 'Буцаасан мөнгийг оруулна уу.'}
            {' '}Анхны төлбөр түүхэнд үлдэж, зарцуулалтын нийт дүнгээс хасагдсан.
          </p>
          {refunded && expense.refundAmount == null && (
            <p className="form-hint">Энэ хуучин буцалт нь гар аргаар бэлэн мөнгөний зээлгүй. Буцагдсан мөнгө аль хэдийн таны үлдэгдэлд багтагдаагүй бол л бичнэ үү.</p>
          )}
          {error && <p id={`${inputId}-error`} className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="btn ghost" disabled={pending} onClick={onClose}>Цуцлах</button>
            <button type="submit" className="btn primary" disabled={pending}>{pending ? 'Хадгалж байна…' : credited > 0 ? 'Буцалтгүй төлбөрийг хадгалах' : 'Буцаан төлбөр нэмэх'}</button>
          </div>
          {refunded && (
            <div className="refund-undo">
              <p className="form-hint">Худалдан авалтыг зарцуулахад буцаах{credited > 0 ? ` ба устгадаг ${formatMoney(credited, currency)} таны тэнцвэрээс` : ''}.</p>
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
