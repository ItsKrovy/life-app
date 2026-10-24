import { Gift } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useAddWish, useMarkWishBought } from '../hooks/useFinance'
import { formatMoney, pluralDays } from '../lib/format'
import {
  activeWishes,
  adviseWish,
  pickWishToTrack,
  sortWishesForTracking,
  wishLabel,
  wishTip,
} from '../lib/wishes'
import type { Wish } from '../types'
import { WishPriorityToggle } from './WishPriorityToggle'

interface WishCardProps {
  wishes: Wish[]
  currency?: string
  leftover?: number
  dailyPlan?: number
}

export function WishCard({
  wishes,
  currency = 'MNT',
  leftover,
  dailyPlan,
}: WishCardProps) {
  const markBought = useMarkWishBought()
  const pending = sortWishesForTracking(activeWishes(wishes))
  const primary = pickWishToTrack(pending, leftover)
  if (!primary) return null

  const advice = adviseWish(primary, { leftover, dailyPlan })
  const extras = pending.filter((w) => w.id !== primary.id)
  const saved = leftover ?? 0
  const progress = primary.amount > 0
    ? Math.min(100, (Math.max(0, saved) / primary.amount) * 100)
    : 0

  return (
    <section className="card wish-card">
      <div className="wish-card-head">
        <div className="pace-banner-icon">
          <Gift size={22} />
        </div>
        <div>
          <p className="eyebrow">{primary.priority ? 'Saving for · Priority' : 'Saving for'}</p>
          <h2>{wishLabel(primary)}</h2>
          <p className="muted">{wishTip(advice, currency)}</p>
        </div>
      </div>

      <div className="wish-progress">
        <div className="progress-track">
          <div
            className={`progress-fill ${advice.leftoverCovers ? 'tone-good' : 'tone-wish'}`}
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="budget-meta">
          <span>
            {formatMoney(Math.max(0, saved), currency)} leftover
          </span>
          <span>{formatMoney(primary.amount, currency)} goal</span>
        </div>
      </div>

      {extras.length > 0 && (
        <ul className="loan-card-extras">
          {extras.map((wish) => {
            const extra = adviseWish(wish, { leftover, dailyPlan })
            return (
              <li key={wish.id}>
                <div className="loan-item-main wish-extra-main">
                  <strong>{wishLabel(wish)}</strong>
                  <span>
                    {formatMoney(Math.max(0, leftover ?? 0), currency)} of{' '}
                    {formatMoney(wish.amount, currency)}
                    {extra.leftoverCovers
                      ? ' · ready'
                      : extra.daysToCover != null
                        ? ` · ~${pluralDays(extra.daysToCover)}`
                        : ''}
                  </span>
                </div>
                <WishPriorityToggle wish={wish} />
              </li>
            )
          })}
        </ul>
      )}

      <div className="loan-card-actions">
        <WishPriorityToggle key={primary.id} wish={primary} />
        <button
          type="button"
          className={advice.leftoverCovers ? 'btn primary' : 'btn secondary'}
          disabled={markBought.isPending}
          onClick={() => {
            if (confirm(`Mark ${wishLabel(primary)} as bought?`)) {
              void markBought.mutateAsync(primary.id)
            }
          }}
        >
          {markBought.isPending ? 'Saving…' : 'Mark bought'}
        </button>
      </div>
    </section>
  )
}

interface WishFormProps {
  currency?: string
  compact?: boolean
  onSaved?: () => void
}

export function WishForm({
  currency = 'MNT',
  compact,
  onSaved,
}: WishFormProps) {
  const addWish = useAddWish()
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [priority, setPriority] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Name what you want to buy')
      return
    }
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter how much it costs')
      return
    }
    try {
      await addWish.mutateAsync({ name: trimmed, amount: num, priority })
      setName('')
      setAmount('')
      setPriority(false)
      onSaved?.()
    } catch {
      setError('Could not save this goal')
    }
  }

  return (
    <form
      className={compact ? 'settings-form wish-form compact' : 'settings-form wish-form'}
      onSubmit={(e) => void handleSubmit(e)}
    >
      <div className="form-grid-2">
        <div className="form-row">
          <label htmlFor="wish-name">What are you saving for?</label>
          <input
            id="wish-name"
            type="text"
            placeholder="2nd monitor"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            required
          />
        </div>
        <div className="form-row amount-row">
          <label htmlFor="wish-amount">Amount ({currency})</label>
          <div className="amount-input-wrap">
            <span className="currency-prefix">
              {currency === 'MNT' ? '₮' : currency === 'USD' ? '$' : currency}
            </span>
            <input
              id="wish-amount"
              type="number"
              inputMode="numeric"
              min="0"
              step="any"
              placeholder="450000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>
        </div>
      </div>
      <label className="wish-priority">
        <input
          type="checkbox"
          checked={priority}
          aria-label="Make this a priority"
          onChange={(e) => setPriority(e.target.checked)}
        />
        <span>Priority · track this goal first</span>
      </label>
      {error && <p className="form-error">{error}</p>}
      <button
        type="submit"
        className="btn primary"
        disabled={addWish.isPending}
      >
        <Gift size={16} />
        {addWish.isPending ? 'Saving…' : 'Save this goal'}
      </button>
    </form>
  )
}
