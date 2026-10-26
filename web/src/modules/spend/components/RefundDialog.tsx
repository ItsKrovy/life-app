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
    if (!valid) { setError('Enter a refund amount greater than zero.'); return }
    setError('')
    try { await onSave(amount); onClose() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not record the refund. Please try again.') }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose() }}>
      <DialogContent className="spend-module expense-dialog refund-dialog" onEscapeKeyDown={(event) => { if (pending) event.preventDefault() }}>
        <DialogHeader>
          <DialogTitle>{refunded ? 'Edit refund' : 'Record refund'}</DialogTitle>
          <DialogDescription>
            {expense.note || 'Purchase'} · Originally paid {formatMoney(expense.amount, currency)}.
            Enter how much you actually received. It will be added to your spending balance immediately.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => { void submit(event) }} noValidate>
          <label htmlFor={inputId}>Amount received ({currency})</label>
          <input id={inputId} type="text" inputMode="decimal" autoFocus autoComplete="off"
            value={draft} disabled={pending} aria-invalid={Boolean(error)}
            aria-describedby={error ? `${inputId}-error` : `${inputId}-hint`}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => { setDraft(event.target.value); setError('') }} />
          <p className="form-hint" id={`${inputId}-hint`}>
            {valid ? delta > 0 ? `Adds ${formatMoney(delta, currency)} to your balance.`
              : delta < 0 ? `Removes ${formatMoney(-delta, currency)} from the previously recorded refund.`
                : 'This amount is already included in your balance.' : 'Enter the returned amount.'}
            {' '}The original payment stays in history and is excluded from spending totals.
          </p>
          {refunded && expense.refundAmount == null && (
            <p className="form-hint">This older refund has no manual cash credit. Record it only if the returned money has not already been included in your balance.</p>
          )}
          {error && <p id={`${inputId}-error`} className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="btn ghost" disabled={pending} onClick={onClose}>Cancel</button>
            <button type="submit" className="btn primary" disabled={pending}>{pending ? 'Saving…' : credited > 0 ? 'Save refund' : 'Add refund'}</button>
          </div>
          {refunded && (
            <div className="refund-undo">
              <p className="form-hint">Undo restores the purchase to spending{credited > 0 ? ` and removes ${formatMoney(credited, currency)} from your balance` : ''}.</p>
              <button type="button" className="btn danger" disabled={pending} onClick={() => {
                setError('')
                void onUndo().then(onClose).catch(() => setError('Could not undo the refund. Please try again.'))
              }}>Undo refund</button>
            </div>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
