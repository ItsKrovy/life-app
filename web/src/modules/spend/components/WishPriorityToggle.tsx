import { useState } from 'react'
import { useSetWishPriority } from '../hooks/useFinance'
import { wishLabel } from '../lib/wishes'
import type { Wish } from '../types'

export function WishPriorityToggle({ wish }: { wish: Wish }) {
  const setPriority = useSetWishPriority()
  const [error, setError] = useState('')

  async function changePriority(priority: boolean) {
    setError('')
    try {
      await setPriority.mutateAsync({ id: wish.id, priority })
    } catch {
      setError('Өргөдлийг хадгалж чадаагүй')
    }
  }

  return (
    <div className="wish-priority-control">
      <label className="wish-priority">
        <input
          type="checkbox"
          checked={Boolean(wish.priority)}
          disabled={setPriority.isPending}
          aria-label={`Нэн тэргүүнд тавих ${wishLabel(wish)}`}
          onChange={(e) => void changePriority(e.target.checked)}
        />
        <span>Өргөдлөлт</span>
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  )
}
