import { Link } from '@tanstack/react-router'
import { subscriptionsStore } from '@/modules/subscriptions/lib/store'
import { billAmount, occurrenceId, unpaidSchedules } from '@/modules/subscriptions/lib/calc'
import { servicePeriod } from '@/modules/subscriptions/lib/period'
import { suggestedExpenseBills } from '../lib/link-expense-bill'
import { format } from 'date-fns'
import { Plus, Save, X } from 'lucide-react'
import { useState, useSyncExternalStore, type FormEvent } from 'react'
import {
  getSpendCategories,
  isTrackingEnabled,
  type CategoryId,
  type Expense,
} from '../types'
import {
  useAddExpense,
  useSelfTax,
  useSettings,
  useUpdateExpense,
  useLinkExpenseToBill,
} from '../hooks/useFinance'
import { formatShortAmount } from '../lib/format'
import { selfTaxOnAmount } from '../lib/selfTax'

interface ExpenseFormProps {
  initial?: Expense | null
  onDone?: () => void
  compact?: boolean
}

export function ExpenseForm({ initial, onDone, compact }: ExpenseFormProps) {
  const add = useAddExpense()
  const update = useUpdateExpense()
  const linkBill = useLinkExpenseToBill()
  const bills = useSyncExternalStore(subscriptionsStore.subscribe, subscriptionsStore.get, subscriptionsStore.getServer)
  const [selectedBill, setSelectedBill] = useState('')
  const [rejected, setRejected] = useState<string[]>([])
  const linked = Boolean(initial?.billOccurrenceId)
  const { data: settings } = useSettings()
  const { data: selfTax } = useSelfTax()
  const currency = settings?.currency ?? 'MNT'
  const tracking = isTrackingEnabled(settings)
  const isEdit = Boolean(initial)

  const [amount, setAmount] = useState(
    initial ? String(initial.amount) : '',
  )
  const [category, setCategory] = useState<CategoryId>(
    initial?.category ?? 'food',
  )
  const [note, setNote] = useState(initial?.note ?? '')
  const [date, setDate] = useState(
    initial?.date ?? format(new Date(), 'yyyy-MM-dd'),
  )
  const [error, setError] = useState('')
  const [justSaved, setJustSaved] = useState(false)
  const [punishmentTotal, setPunishmentTotal] = useState<number | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter a valid amount greater than 0')
      return
    }

    if (!isEdit && !tracking) {
      setError('Tracking is off — expenses are not recorded')
      return
    }

    try {
      if (isEdit && initial) {
        const chosen = unpaidSchedules(bills).find((bill) => occurrenceId(bill.id, bill.nextDue) === selectedBill)
        if (selectedBill && category === 'bills' && !chosen) throw new Error('This bill changed. Select it again.')
        if (chosen && category === 'bills') {
          await linkBill.mutateAsync({ id: initial.id, amount: num, category, note, date, billId: chosen.id, dueDate: chosen.nextDue })
        } else {
        await update.mutateAsync({
          id: initial.id,
          amount: num,
          category,
          note,
          date,
        })
        }
        onDone?.()
      } else {
        const result = await add.mutateAsync({
          amount: num,
          category,
          note,
          date,
        })
        setAmount('')
        setNote('')
        setCategory('food')
        setDate(format(new Date(), 'yyyy-MM-dd'))
        setPunishmentTotal(result.selfTaxAccrued)
        setJustSaved(true)
        window.setTimeout(() => setJustSaved(false), 2800)
        onDone?.()
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save expense')
    }
  }

  const pending = add.isPending || update.isPending || linkBill.isPending
  const candidates = suggestedExpenseBills(bills, Number(amount), date).filter((bill) => !rejected.includes(occurrenceId(bill.id, bill.nextDue)))
  const suggestion = candidates[0]
  const allBills = unpaidSchedules(bills)
  const period = suggestion ? servicePeriod(suggestion) : null
  const resetMatch = () => { setSelectedBill(''); setRejected([]) }
  const typedAmount = Number(amount)
  const thisTax =
    !isEdit && Number.isFinite(typedAmount)
      ? selfTaxOnAmount(typedAmount, selfTax.rate)
      : 0
  const projectedPot = selfTax.accrued + thisTax

  return (
    <form
      className={compact ? 'expense-form compact' : 'expense-form'}
      onSubmit={(e) => void handleSubmit(e)}
    >
      {!compact && (
        <div className="form-header">
          <h2>{isEdit ? 'Edit expense' : 'Log spending'}</h2>
        </div>
      )}

      <div className="form-row amount-row">
        <label htmlFor="amount">Amount ({currency})</label>
        <div className="amount-input-wrap">
          <span className="currency-prefix">
            {currency === 'MNT' ? '₮' : currency === 'USD' ? '$' : currency}
          </span>
          <input
            id="amount"
            type="number"
            inputMode="numeric"
            min="0"
            step="any"
            placeholder={currency === 'MNT' ? '50000' : '0.00'}
            value={amount}
            onChange={(e) => { setAmount(e.target.value); resetMatch() }}
            autoFocus={!isEdit && tracking}
            required
            disabled={linked || (!isEdit && !tracking)}
          />
        </div>
        {!isEdit && thisTax > 0 && (
          <p className="form-hint self-tax-hint">
            +{formatShortAmount(thisTax)} punishment · total{' '}
            {formatShortAmount(projectedPot)}
          </p>
        )}
      </div>

      <div className="form-row">
        <label>Category</label>
        <div className="category-grid">
          {getSpendCategories(settings).map((c) => (
            <button
              key={c.id}
              type="button"
              className={
                category === c.id ? 'category-chip active' : 'category-chip'
              }
              style={
                category === c.id
                  ? {
                      borderColor: c.color,
                      background: `${c.color}22`,
                    }
                  : undefined
              }
              disabled={linked}
              aria-pressed={category === c.id}
              onClick={() => { setCategory(c.id); resetMatch() }}
            >
              <span>{c.emoji}</span>
              <span>{c.label}</span>
            </button>
          ))}
        </div>
      </div>

      {isEdit && category === 'bills' && !linked && (
        <div className="form-row">
          <label htmlFor="expense-bill">Link to bill (optional)</label>
          {!selectedBill && suggestion && currency === 'MNT' && (
            <div>
              <p>Is this bill what you meant: <strong>{suggestion.name}</strong>?</p>
              <p className="form-hint">₮{billAmount(suggestion).toLocaleString()} · Due {suggestion.nextDue}
                {period ? ` · Service ${period.start} – ${period.end}` : ''}</p>
              <button type="button" className="btn ghost" onClick={() => setSelectedBill(occurrenceId(suggestion.id, suggestion.nextDue))}>Yes, link this bill</button>
              <button type="button" className="btn ghost" onClick={() => setRejected([...rejected, occurrenceId(suggestion.id, suggestion.nextDue)])}>No, show another</button>
            </div>
          )}
          {!selectedBill && (!suggestion || currency !== 'MNT') && <p className="form-hint">No matching bills found. Add a bill, select another bill, or keep as ordinary spending.</p>}
          <select id="expense-bill" value={selectedBill} disabled={currency !== 'MNT'} onChange={(e) => setSelectedBill(e.target.value)}>
            <option value="">Keep as ordinary spending</option>
            {allBills.map((bill) => <option key={occurrenceId(bill.id, bill.nextDue)} value={occurrenceId(bill.id, bill.nextDue)}>{bill.name} · due {bill.nextDue}</option>)}
          </select>
          {currency !== 'MNT' && <p className="form-hint">Bill linking requires an expense in MNT.</p>}
          {selectedBill && <p className="form-hint">Saving marks this bill paid. {allBills.find((bill) => occurrenceId(bill.id, bill.nextDue) === selectedBill)?.essential ? 'This expense draws the reserved fund and stays out of your spending limit.' : 'This expense still counts toward your spending limit.'}</p>}
          <Link to="/$module" params={{ module: 'subscriptions' }}>Add or manage bills</Link>
        </div>
      )}
      {linked && <p className="form-hint">Linked bill payment. To change the amount, date, or bill, undo the payment in Bills first.</p>}

      <div className="form-grid-2">
        <div className="form-row">
          <label htmlFor="date">Date</label>
          <input
            id="date"
            type="date"
            value={date}
            max={format(new Date(), 'yyyy-MM-dd')}
            disabled={linked}
            onChange={(e) => { setDate(e.target.value); resetMatch() }}
            required
          />
        </div>
        <div className="form-row">
          <label htmlFor="note">Note (optional)</label>
          <input
            id="note"
            type="text"
            placeholder="Coffee, Uber, groceries…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={120}
          />
        </div>
      </div>

      {!isEdit && !tracking && (
        <p className="form-hint">
          Tracking is off. Turn it on (or start a new cycle) to add expenses.
        </p>
      )}
      {error && <p className="form-error">{error}</p>}
      {justSaved && !isEdit && (
        <p className="form-success">
          {punishmentTotal != null && punishmentTotal > 0
            ? `Total ${formatShortAmount(punishmentTotal)} as punishment`
            : 'Saved'}
        </p>
      )}

      <div className="form-actions">
        {isEdit && (
          <button type="button" className="btn ghost" onClick={onDone}>
            <X size={16} /> Cancel
          </button>
        )}
        <button
          type="submit"
          className="btn primary"
          disabled={pending || (!isEdit && !tracking)}
        >
          {isEdit ? <Save size={16} /> : <Plus size={16} />}
          {pending ? 'Saving…' : isEdit ? 'Save changes' : 'Add expense'}
        </button>
      </div>
    </form>
  )
}
