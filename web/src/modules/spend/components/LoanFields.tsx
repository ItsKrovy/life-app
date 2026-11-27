interface LoanFieldsProps {
  amount: string
  dueDate: string
  note: string
  currency?: string
  idPrefix: string
  onAmount: (value: string) => void
  onDueDate: (value: string) => void
  onNote: (value: string) => void
  minDate?: string
}

export function LoanFields({
  amount,
  dueDate,
  note,
  currency = 'MNT',
  idPrefix,
  onAmount,
  onDueDate,
  onNote,
  minDate,
}: LoanFieldsProps) {
  return (
    <div className="loan-fields">
      <div className="form-grid-2">
        <div className="form-row amount-row">
          <label htmlFor={`${idPrefix}-amount`}>Үүнтэй холбоотой хэмжээ ({currency})</label>
          <div className="amount-input-wrap">
            <span className="currency-prefix">
              {currency === 'MNT' ? '₮' : currency === 'USD' ? '$' : currency}
            </span>
            <input
              id={`${idPrefix}-amount`}
              type="number"
              inputMode="numeric"
              min="0"
              step="any"
              placeholder="500000"
              value={amount}
              onChange={(e) => onAmount(e.target.value)}
              required
            />
          </div>
        </div>
        <div className="form-row">
          <label htmlFor={`${idPrefix}-due`}>Төлөх огноо</label>
          <input
            id={`${idPrefix}-due`}
            type="date"
            value={dueDate}
            min={minDate}
            onChange={(e) => onDueDate(e.target.value)}
            required
          />
        </div>
      </div>
      <div className="form-row">
        <label htmlFor={`${idPrefix}-note`}>Нэр (зөвхөн сонголттой)</label>
        <input
          id={`${idPrefix}-note`}
          type="text"
          placeholder="Машины зээл, банк гэх мэт."
          value={note}
          onChange={(e) => onNote(e.target.value)}
          maxLength={80}
        />
      </div>
    </div>
  )
}
