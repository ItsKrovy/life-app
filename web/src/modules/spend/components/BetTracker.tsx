import { useState } from 'react'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { useAppData } from '../hooks/useFinance'
import { updateAppData } from '../lib/storage'
import { betSummary, removeBet, setBet } from '../lib/bets'
import { formatMoney } from '../lib/format'
import type { Expense } from '../types'

export function FlagBetDialog({ expense, onClose }: { expense: Expense; onClose: () => void }) {
  const [odds, setOdds] = useState(String(expense.bet?.odds ?? ''))
  const [status, setStatus] = useState<'pending' | 'won' | 'lost'>(expense.bet?.status ?? 'pending')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent>
        <DialogTitle>Туг бооцооны зардал</DialogTitle>
        <DialogDescription>Энэ одоо байгаа төлбөрийн магадлалыг тэмдэглэнэ үү. Бодлогдсон буцалт нь таны тэнцлийг нэмэгдүүлэхгүй.</DialogDescription>
        <form onSubmit={async (event) => {
          event.preventDefault()
          setSaving(true); setError('')
          try {
            await updateAppData((data) => setBet(data, expense.id, Number(odds), status))
            onClose()
          } catch (err) { setError(err instanceof Error ? err.message : 'Тоглолтыг хадгалах боломжгүй.') }
          finally { setSaving(false) }
        }}>
          <label className="grid gap-2">Ардын тооны магадлал
            <input className="rounded border p-2" type="number" min="1.000001" step="any" required value={odds} placeholder="1.61" onChange={(e) => setOdds(e.target.value)} />
          </label>
          <label className="my-3 grid gap-2">Үр дүн
            <select className="rounded border p-2" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="pending">Үргэлжлүүлэлт</option><option value="lost">алдсан</option><option value="won">Явсан</option>
            </select>
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="rounded border px-4 py-2" disabled={saving} type="submit">{saving ? 'Хадгалж байна…' : 'Тоглолтыг хадгалах'}</button>
          {expense.bet && <button className="ml-3 rounded border px-4 py-2" disabled={saving} type="button" onClick={async () => {
            setSaving(true); setError('')
            try { await updateAppData((d) => removeBet(d, expense.id)); onClose() }
            catch (err) { setError(err instanceof Error ? err.message : 'Тэмдэгчийг зайлуулж чадахгүй.') }
            finally { setSaving(false) }
          }}>Тэмдэгчийг хасах</button>}
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function BetTracker({ overview = false }: { overview?: boolean }) {
  const { data } = useAppData()
  const [dismissed, setDismissed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  if (!data) return null
  const stats = betSummary(data)
  if (!stats.bets.length) return null
  const money = (n: number) => formatMoney(n, data.settings.currency, { precise: true })
  const settle = async (expense: Expense, status: 'won' | 'lost') => {
    setSaving(true); setError('')
    try { await updateAppData((d) => setBet(d, expense.id, expense.bet!.odds, status)) }
    catch (err) { setError(err instanceof Error ? err.message : 'Үр дүнг хадгалах боломжгүй.') }
    finally { setSaving(false) }
  }
  return <>
    {overview && <section className="card" aria-label="Тоглолтын ерөнхий мэдээлэл">
      <h2>Тоглоом · насан туршид</h2>
      <p>Цэвэр үр дүн: <strong>{stats.net > 0 ? '+' : ''}{money(stats.net)}</strong></p>
      <p>{stats.wins} ялалт байгуулсан · {stats.lossesCount} алдагдсан · ялалтын хувь {stats.winRate === null ? '—' : `${stats.winRate.toFixed(1)}%`}</p>
      <p>Ялалтын ашиг {money(stats.profit)} · Алдагдсан хувьцаа {money(stats.losses)}</p>
      <p>Нийт барьсан {money(stats.staked)} · хүлээгдэж байна / эрсдэлд байна {money(stats.atRisk)}</p>
      <p>Ялалтаас хүлээгдэж буй ашиг орлого: {money(stats.expectedReturns)} (урьдчилсан хувьцааг багтаасан; таны дансанд нэмэгдээгүй).</p>
      <p className="muted">Цэвэр үр дүн нь хүлээгдэж буй бооцоог эс тооцдог бөгөөд бүртгэгдсэн ялалтын өгөөжийг хүлээн авдаг. Үргэлж нь бэлэн мөнгөний урсгал хэвээр байна; зөвхөн алдагдсан бооцоо нь өдөр тутмын зардал гэж тооцогддог.</p>
      {stats.pending.length > 0 && <button className="btn" onClick={() => setDismissed(false)}>Шийдвэрлэх {stats.pending.length} хүлээгдэж буй бооцоо</button>}
    </section>}
    {!overview && <Dialog open={!dismissed && stats.pending.length > 0} onOpenChange={(open) => { if (!open) setDismissed(true) }}>
      <DialogContent>
        <DialogTitle>Тоглоомын зардал тэмдэглэгдсэн байна</DialogTitle>
        <DialogDescription>Ялагдсан эсвэл ялагдсан бооцоо бүрээ тэмдэглэ. Шийдвэрлэгдээгүй бооцоо дараагийн удаа Та зарцуулалтыг нээх үед дахин гарч ирнэ.</DialogDescription>
        {stats.pending.map((expense) => <div key={expense.id} className="grid gap-2 border-b py-3">
          <p>{expense.note || 'Тоглоом'} · {expense.date} · {money(expense.amount)} · магадлал {expense.bet!.odds}</p>
          <p>Ялалт авахад буцаах: {money(Math.round(expense.amount * expense.bet!.odds * 100) / 100)}</p>
          <div className="flex gap-3">
            <button className="rounded border px-3 py-2" disabled={saving} onClick={() => { void settle(expense, 'lost') }}>Марк алдсан</button>
            <button className="rounded border px-3 py-2" disabled={saving} onClick={() => { void settle(expense, 'won') }}>Марк ялалт байгууллаа</button>
          </div>
        </div>)}
        {error && <p role="alert">{error}</p>}
        <button className="rounded border px-3 py-2" onClick={() => setDismissed(true)}>Дараа шийдээрэй</button>
      </DialogContent>
    </Dialog>}
  </>
}
