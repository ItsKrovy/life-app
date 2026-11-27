import { Trash2 } from 'lucide-react'
import { useDeleteWish, useMarkWishBought } from '../hooks/useFinance'
import { formatMoney, pluralDays } from '../lib/format'
import { activeWishes, adviseWish, sortWishesForTracking, wishLabel } from '../lib/wishes'
import type { Wish } from '../types'
import { WishForm } from './WishCard'
import { WishPriorityToggle } from './WishPriorityToggle'

interface WishManagerProps {
  wishes: Wish[]
  currency?: string
  paused?: boolean
  leftover?: number
  dailyPlan?: number
  onMessage?: (message: string) => void
}

export function WishManager({
  wishes,
  currency = 'MNT',
  paused = false,
  leftover,
  dailyPlan,
  onMessage,
}: WishManagerProps) {
  const markBought = useMarkWishBought()
  const deleteWish = useDeleteWish()
  const pending = sortWishesForTracking(activeWishes(wishes))

  return (
    <div className="loan-manager">
      {paused && (
        <p className="form-hint">Зээлийн хугацаа дуусах үед гэртээ зогсоосон.</p>
      )}

      <p className="form-hint">
        Яг одоо хамгийн чухал зорилтуудыг нэн түрүүнд шалгаарай. Нэн түрүүнд зорилтуудыг дагаж мөрдөж байна.
      </p>

      {pending.length > 0 && (
        <ul className="loan-list" aria-label="Авах жагсаалтын зорилтууд">
          {pending.map((wish) => {
            const advice = adviseWish(wish, { leftover, dailyPlan })
            const saved = leftover ?? 0
            return (
              <li key={wish.id} className="loan-item wish-item">
                <div className="loan-item-main">
                  <strong>{wishLabel(wish)}</strong>
                  <span className="muted">
                    {formatMoney(Math.max(0, saved), currency)} үлдэгдэл{' '}
                    {formatMoney(wish.amount, currency)}
                    {advice.leftoverCovers
                      ? ' · бэлэн байна'
                      : advice.daysToCover != null
                        ? ` · ~${pluralDays(advice.daysToCover)}`
                        : advice.stillNeeded > 0
                          ? ` · ${formatMoney(advice.stillNeeded, currency)} илүү`
                          : ''}
                  </span>
                </div>
                <div className="loan-item-actions">
                  <WishPriorityToggle wish={wish} />
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={markBought.isPending}
                    onClick={() => {
                      if (confirm(`Марк ${wishLabel(wish)} худалдан авсан шиг?`)) {
                        void markBought.mutateAsync(wish.id).then(() => {
                          onMessage?.('Goal marked bought')
                        })
                      }
                    }}
                  >
                    Марк худалдан авсан
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label={`Устгах ${wishLabel(wish)}`}
                    disabled={deleteWish.isPending}
                    onClick={() => {
                      if (confirm(`Устгах ${wishLabel(wish)}?`)) {
                        void deleteWish.mutateAsync(wish.id)
                      }
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <WishForm
        currency={currency}
        onSaved={() => onMessage?.('Goal saved')}
      />
    </div>
  )
}
