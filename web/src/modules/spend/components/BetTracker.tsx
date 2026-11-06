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
        <DialogTitle>Flag bet expense</DialogTitle>
        <DialogDescription>Record the odds for this existing payment. Expected returns do not increase your balance.</DialogDescription>
        <form onSubmit={async (event) => {
          event.preventDefault()
          setSaving(true); setError('')
          try {
            await updateAppData((data) => setBet(data, expense.id, Number(odds), status))
            onClose()
          } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save bet.') }
          finally { setSaving(false) }
        }}>
          <label className="grid gap-2">Decimal odds
            <input className="rounded border p-2" type="number" min="1.000001" step="any" required value={odds} placeholder="1.61" onChange={(e) => setOdds(e.target.value)} />
          </label>
          <label className="my-3 grid gap-2">Outcome
            <select className="rounded border p-2" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="pending">Pending</option><option value="lost">Lost</option><option value="won">Won</option>
            </select>
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="rounded border px-4 py-2" disabled={saving} type="submit">{saving ? 'Saving…' : 'Save bet'}</button>
          {expense.bet && <button className="ml-3 rounded border px-4 py-2" disabled={saving} type="button" onClick={async () => {
            setSaving(true); setError('')
            try { await updateAppData((d) => removeBet(d, expense.id)); onClose() }
            catch (err) { setError(err instanceof Error ? err.message : 'Unable to remove flag.') }
            finally { setSaving(false) }
          }}>Remove flag</button>}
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
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to save outcome.') }
    finally { setSaving(false) }
  }
  return <>
    {overview && <section className="card" aria-label="Betting overview">
      <h2>Betting · lifetime</h2>
      <p>Net result: <strong>{stats.net > 0 ? '+' : ''}{money(stats.net)}</strong></p>
      <p>{stats.wins} won · {stats.lossesCount} lost · Win rate {stats.winRate === null ? '—' : `${stats.winRate.toFixed(1)}%`}</p>
      <p>Profit on wins {money(stats.profit)} · Lost stakes {money(stats.losses)}</p>
      <p>Total staked {money(stats.staked)} · Pending / at risk {money(stats.atRisk)}</p>
      <p>Expected returns from wins: {money(stats.expectedReturns)} (includes returned stakes; not added to your account).</p>
      <p className="muted">Net result excludes pending bets and assumes the recorded winning returns. Stakes remain cash outflows; only lost bets count as daily spending.</p>
      {stats.pending.length > 0 && <button className="btn" onClick={() => setDismissed(false)}>Resolve {stats.pending.length} pending bets</button>}
    </section>}
    {!overview && <Dialog open={!dismissed && stats.pending.length > 0} onOpenChange={(open) => { if (!open) setDismissed(true) }}>
      <DialogContent>
        <DialogTitle>There is a flagged bet expense</DialogTitle>
        <DialogDescription>Mark each bet lost or won. Unresolved bets will appear again next time you open Spending.</DialogDescription>
        {stats.pending.map((expense) => <div key={expense.id} className="grid gap-2 border-b py-3">
          <p>{expense.note || 'Bet'} · {expense.date} · {money(expense.amount)} · odds {expense.bet!.odds}</p>
          <p>Return if won: {money(Math.round(expense.amount * expense.bet!.odds * 100) / 100)}</p>
          <div className="flex gap-3">
            <button className="rounded border px-3 py-2" disabled={saving} onClick={() => { void settle(expense, 'lost') }}>Mark lost</button>
            <button className="rounded border px-3 py-2" disabled={saving} onClick={() => { void settle(expense, 'won') }}>Mark won</button>
          </div>
        </div>)}
        {error && <p role="alert">{error}</p>}
        <button className="rounded border px-3 py-2" onClick={() => setDismissed(true)}>Decide later</button>
      </DialogContent>
    </Dialog>}
  </>
}
