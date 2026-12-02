import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { removeBet, setBet } from '../lib/bets'
import { updateAppData } from '../lib/storage'
import type { AppData, Expense } from '../types'

export function FlagBetDialog({ expense, onClose }: { expense: Expense; onClose: () => void }) {
  const [odds, setOdds] = useState(String(expense.bet?.odds ?? ''))
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const bet = expense.bet

  async function save(change: (data: AppData) => AppData) {
    setSaving(true)
    setError('')
    try {
      await updateAppData(change)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Бооцооны тэмдэглэгээг хадгалж чадсангүй.')
    } finally {
      setSaving(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void save((data) => setBet(data, expense.id, Number(odds), bet?.status ?? 'pending'))
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{bet ? 'Бооцооны коэффициент засах' : 'Бооцоо гэж тэмдэглэх'}</DialogTitle>
          <DialogDescription>Үр дүн болон мөнгө таталтыг «Бооцоо» хэсэгт бүртгэнэ.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <div className="grid gap-2">
            <Label htmlFor="bet-odds">Аравтын коэффициент</Label>
            <Input id="bet-odds" type="number" inputMode="decimal" min="1.000001" step="any" required
              value={odds} placeholder="1.61" onChange={(event) => setOdds(event.target.value)} disabled={saving} />
          </div>
          {error && <p className="text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            {bet && !bet.workflow && (
              <Button variant="destructive" type="button" disabled={saving}
                onClick={() => { void save((data) => removeBet(data, expense.id)) }}>Тэмдэглэгээ арилгах</Button>
            )}
            <Button variant="outline" type="button" disabled={saving} onClick={onClose}>Цуцлах</Button>
            <Button type="submit" disabled={saving}>{bet ? 'Хадгалах' : 'Тэмдэглэх'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
