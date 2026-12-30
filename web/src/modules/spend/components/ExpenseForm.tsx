import { Link } from '@tanstack/react-router'
import { Switch } from '@/components/ui/switch'
import { subscriptionsStore } from '@/modules/subscriptions/lib/store'
import { billAmount, occurrenceId, paymentSchedules } from '@/modules/subscriptions/lib/calc'
import { servicePeriod } from '@/modules/subscriptions/lib/period'
import { suggestedExpenseBills } from '../lib/link-expense-bill'
import { format } from 'date-fns'
import { Plus, Save, X } from 'lucide-react'
import { useId, useState, useSyncExternalStore, type FormEvent } from 'react'
import {
  canEditExpenseSource,
  getSpendCategories,
  isTrackingEnabled,
  usesDifferentSource,
  type CategoryId,
  type Expense,
} from '../types'
import {
  useAddExpense,
  useSettings,
  useUpdateExpense,
  useLinkExpenseToBill,
} from '../hooks/useFinance'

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
  const currency = settings?.currency ?? 'MNT'
  const tracking = isTrackingEnabled(settings)
  const isEdit = Boolean(initial)
  const sourceId = useId()
  const sourceEditable = !initial || canEditExpenseSource(initial)
  const originalSource = initial ? usesDifferentSource(initial) : false
  const [differentSource, setDifferentSource] = useState(originalSource)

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

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) {
      setError('0-ээс их хүчин төгөлдөр хэмжээг оруулна уу')
      return
    }

    if (!isEdit && !tracking) {
      setError('Бүртгэл унтраалттай тул зарлага хадгалагдахгүй')
      return
    }

    try {
      const draft = { amount: num, category, note, date,
        ...(sourceEditable && differentSource !== originalSource ? { differentSource } : {}) }
      if (isEdit && initial) {
        const chosen = allBills.find((bill) => occurrenceId(bill.id, bill.nextDue) === selectedBill)
        if (selectedBill && category === 'bills' && !chosen) throw new Error('Төлбөрийн хуваарь өөрчлөгдсөн байна. Төлбөрөө дахин сонгоно уу.')
        if (chosen && category === 'bills') {
          await linkBill.mutateAsync({ id: initial.id, ...draft, billId: chosen.id, dueDate: chosen.nextDue })
        } else {
          // A sync may have changed other fields while this dialog was open.
          await update.mutateAsync({
            id: initial.id,
            ...(num !== initial.amount && { amount: num }),
            ...(category !== initial.category && { category }),
            ...(note !== initial.note && { note }),
            ...(date !== initial.date && { date }),
            differentSource: draft.differentSource,
          })
        }
        onDone?.()
      } else {
        await add.mutateAsync(draft)
        setDifferentSource(false)
        setAmount('')
        setNote('')
        setCategory('food')
        setDate(format(new Date(), 'yyyy-MM-dd'))
        setJustSaved(true)
        window.setTimeout(() => setJustSaved(false), 2800)
        onDone?.()
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Зардлыг хэмнэж чадаагүй')
    }
  }

  const pending = add.isPending || update.isPending || linkBill.isPending
  const candidates = suggestedExpenseBills(bills, Number(amount), date).filter((bill) => !rejected.includes(occurrenceId(bill.id, bill.nextDue)))
  const suggestion = candidates[0]
  const allBills = paymentSchedules(bills)
  const period = suggestion ? servicePeriod(suggestion) : null
  const resetMatch = () => { setSelectedBill(''); setRejected([]) }

  return (
    <form
      className={compact ? 'expense-form compact' : 'expense-form'}
      onSubmit={(e) => void handleSubmit(e)}
    >
      {!compact && (
        <div className="form-header">
          <h2>{isEdit ? 'Зарлага засах' : 'Хөрөнгийн зардал'}</h2>
        </div>
      )}

      <div className="form-row amount-row">
        <label htmlFor="amount">Үнийн дүн ({currency})</label>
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
      </div>

      <div className="form-row">
        <label>Ангилал</label>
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
          <label htmlFor="expense-bill">Төлбөртэй холбох (заавал биш)</label>
          {!selectedBill && suggestion && currency === 'MNT' && (
            <div>
              <p><strong>{suggestion.name}</strong> төлбөртэй холбох уу?</p>
              <p className="form-hint">₮{billAmount(suggestion).toLocaleString()} · {suggestion.frequency === 'hourly' ? 'Hourly нөхөлт' : suggestion.nextDue}
                {period ? ` · Үйлчилгээ ${period.start} – ${period.end}` : ''}</p>
              <button type="button" className="btn ghost" onClick={() => setSelectedBill(occurrenceId(suggestion.id, suggestion.nextDue))}>Энэ төлбөрийг холбох</button>
              <button type="button" className="btn ghost" onClick={() => setRejected([...rejected, occurrenceId(suggestion.id, suggestion.nextDue)])}>Үгүй ээ, өөр нэг үзүүлээрэй</button>
            </div>
          )}
          {!selectedBill && (!suggestion || currency !== 'MNT') && <p className="form-hint">Үүнтэй нийцсэн төлбөр олдоогүй. Төлбөр нэмэх, өөр төлбөр сонгох эсвэл ердийн зардал болгон хадгалах.</p>}
          <select id="expense-bill" value={selectedBill} disabled={currency !== 'MNT'} onChange={(e) => setSelectedBill(e.target.value)}>
            <option value="">Энгийн зардал болгон хадгалах</option>
            {allBills.map((bill) => <option key={occurrenceId(bill.id, bill.nextDue)} value={occurrenceId(bill.id, bill.nextDue)}>{bill.name} · {bill.frequency === 'hourly' ? 'Hourly нөхөлт' : `төлөх хугацаа ${bill.nextDue}`}</option>)}
          </select>
          {currency !== 'MNT' && <p className="form-hint">Биллийн холболт нь MNT-ийн зардлыг шаарддаг.</p>}
          {selectedBill && <p className="form-hint">Хадгалахад энэ төлбөрийг төлсөнд тооцно. {!differentSource && (allBills.find((bill) => occurrenceId(bill.id, bill.nextDue) === selectedBill)?.essential ? 'Дүнг Нөөцөлсөн сангаас суутгах бөгөөд өдрийн зарлагын хязгаарт тооцохгүй.' : 'Энэ зарлага өдрийн зарлагын хязгаарт тооцогдоно.')}</p>}
          <Link to="/$module" params={{ module: 'subscriptions' }}>Төлбөр нэмэх эсвэл удирдах</Link>
        </div>
      )}
      {linked && <p className="form-hint">Төлбөртэй холбосон зарлага. Дүн, огноо эсвэл ангиллыг өөрчлөхийн тулд эхлээд төлөлтийг буцаана уу.</p>}

      <div className="form-grid-2">
        <div className="form-row">
          <label htmlFor="date">Огноо</label>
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
          <label htmlFor="note">Анхааруулга (зөвчлөх боломжгүй)</label>
          <input
            id="note"
            type="text"
            placeholder="Кофэй, Uber, хүнсний бүтээгдэхүүн…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={120}
          />
        </div>
      </div>

      {sourceEditable && (
        <div className="form-row">
          <label htmlFor={sourceId} className="tracking-switch-label" title="Charged from different source">
            <Switch id={sourceId} checked={differentSource} onCheckedChange={setDifferentSource}
              disabled={pending || (!isEdit && !tracking)} aria-describedby={`${sourceId}-hint`} />
            Өөр эх үүсвэрээс төлсөн
          </label>
          <p className="form-hint" id={`${sourceId}-hint`}>
            Идэвхжүүлбэл энэ зарлагыг дансны үлдэгдэл болон өдрийн төсвөөс хасахгүй.
          </p>
        </div>
      )}

      {!isEdit && !tracking && (
        <p className="form-hint">
          Шинэ зардлуудыг нэмэхийн тулд зардлуудыг дараарай.
        </p>
      )}
      {error && <p className="form-error">{error}</p>}
      {justSaved && !isEdit && (
        <p className="form-success">
          Хадгаллаа
        </p>
      )}

      <div className="form-actions">
        {isEdit && (
          <button type="button" className="btn ghost" onClick={onDone}>
            <X size={16} /> Цуцлах
          </button>
        )}
        <button
          type="submit"
          className="btn primary"
          disabled={pending || (!isEdit && !tracking)}
        >
          {isEdit ? <Save size={16} /> : <Plus size={16} />}
          {pending ? 'Хадгалж байна…' : isEdit ? 'Өөрчлөлт хадгалах' : 'Зарлага нэмэх'}
        </button>
      </div>
    </form>
  )
}
