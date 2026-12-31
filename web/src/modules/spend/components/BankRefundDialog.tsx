import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { refreshDocuments } from '@/lib/sync-registry'
import { DEFAULT_TIME_ZONE } from '@/lib/timezone'
import { useAppData } from '../hooks/useFinance'
import { refundCandidates, type BankRefundChange } from '../lib/bank-refund'
import { submitBankRefund } from '../lib/bank-refund.functions'
import { formatMoney } from '../lib/format'
import { SPEND_BLOB_PATH } from '../lib/paths'
import type { BankTransaction } from '../types'

const bankTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: DEFAULT_TIME_ZONE, hour: '2-digit', minute: '2-digit',
})

function Receipt({ receipt, currency }: { receipt: BankTransaction; currency: string }) {
  const income = receipt.direction === 'income'
  return (
    <span className="grid min-w-0 grow gap-1 wrap-anywhere">
      <span className="flex flex-wrap justify-between gap-x-3 font-medium">
        <span>{receipt.note || (income ? 'Банкны орлого' : 'Банкны зарлага')}</span>
        <span className="tabular-nums">{income ? '+' : '−'}{formatMoney(receipt.amount, currency, { precise: true })}</span>
      </span>
      <time dateTime={receipt.occurredAt} className="text-xs text-muted-foreground">
        {receipt.date} · {bankTime.format(new Date(receipt.occurredAt))}
      </time>
    </span>
  )
}

export type BankRefundSelection = { bank: BankTransaction; partner?: BankTransaction; linkedAt?: string }

export function BankRefundDialog({ bank, partner, linkedAt, currency, onClose }: BankRefundSelection & {
  currency: string
  onClose: () => void
}) {
  const { data } = useAppData()
  const options = useMemo(() => partner ? [] : refundCandidates(data, bank.id), [data, bank.id, partner])
  const [selected, setSelected] = useState<BankTransaction>()
  const [retry, setRetry] = useState<BankRefundChange>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const returnFocus = useRef<HTMLElement | null>(null)
  const incoming = bank.direction === 'income'
  const choices = (pending || retry) && selected ? [selected] : options
  const target = partner ?? choices.find(row => row.id === selected?.id)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!target || running.current) return
    const change = retry ?? {
      operationId: crypto.randomUUID().replaceAll('-', ''),
      debitId: incoming ? target.id : bank.id,
      creditId: incoming ? bank.id : target.id,
      linked: !partner,
      ...(partner && { expectedLinkedAt: linkedAt }),
    }
    running.current = true
    setPending(true)
    setError('')
    try {
      const result = await submitBankRefund({ data: change })
      if (result.ok || result.status === 409) await refreshDocuments([SPEND_BLOB_PATH])
      if (result.ok) { onClose(); return }
      setRetry(result.status >= 500 ? change : undefined)
      setError(result.error)
    } catch {
      setRetry(change)
      setError('Хүсэлт хадгалагдсан эсэхийг баталгаажуулж чадсангүй. Дахин шалгана уу.')
    } finally {
      running.current = false
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !pending) onClose() }}>
      <DialogContent showCloseButton={false}
        onOpenAutoFocus={() => { returnFocus.current = document.activeElement as HTMLElement | null }}
        onCloseAutoFocus={event => {
          event.preventDefault()
          returnFocus.current?.focus({ preventScroll: true })
        }}>
        <DialogHeader>
          <DialogTitle>{partner ? 'Буцаалтын холбоосыг салгах уу?' : 'Буцаалттай холбох'}</DialogTitle>
          <DialogDescription>
            {partner
              ? 'Зарлагаар бүртгэсэн төлбөрийг нийт зарлагад буцааж оруулна.'
              : 'Төлбөрийг зарлагаар бүртгэсэн бол нийт зарлагаас хасна.'}
            {' '}Банкны баримтууд болон дансны үлдэгдэл өөрчлөгдөхгүй.
          </DialogDescription>
        </DialogHeader>
        <Receipt receipt={bank} currency={currency} />
        <form className="grid min-w-0 gap-4" onSubmit={submit}>
          {partner ? (
            <div className="rounded-lg border p-3"><Receipt receipt={partner} currency={currency} /></div>
          ) : choices.length ? (
            <fieldset disabled={pending || Boolean(retry)} className="min-w-0">
              <legend className="mb-2 font-medium">{incoming ? 'Анхны төлбөрөө сонгоно уу' : 'Буцаан авсан орлогоо сонгоно уу'}</legend>
              <div className="grid max-h-[38dvh] gap-2 overflow-y-auto">
                {choices.map(choice => (
                  <label key={choice.id} className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 has-checked:border-primary has-checked:bg-primary/5 focus-within:ring-2 focus-within:ring-ring focus-within:ring-inset">
                    <input type="radio" name="receipt" value={choice.id} checked={selected?.id === choice.id}
                      onChange={() => { setSelected(choice); setError('') }} />
                    <Receipt receipt={choice} currency={currency} />
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <p className="text-muted-foreground">
              {incoming ? 'Холбох боломжтой ижил дүнтэй зарлага олдсонгүй.' : 'Холбох боломжтой ижил дүнтэй орлого олдсонгүй.'}
              {' '}Зөвхөн ижил дүнтэй, төлбөр хийсэн өдөр эсвэл түүнээс хойш орсон буцаалтыг холбоно.
            </p>
          )}
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              {partner || choices.length ? 'Цуцлах' : 'Хаах'}
            </Button>
            {(partner || choices.length > 0) && (
              <Button type="submit" disabled={pending || !target}>
                {pending ? 'Хадгалж байна…' : retry ? 'Дахин шалгах' : partner ? 'Холбоосыг салгах' : 'Холбох'}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
