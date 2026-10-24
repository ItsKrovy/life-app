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
      setError('Could not save priority')
    }
  }

  return (
    <div className="wish-priority-control">
      <label className="wish-priority">
        <input
          type="checkbox"
          checked={Boolean(wish.priority)}
          disabled={setPriority.isPending}
          aria-label={`Prioritize ${wishLabel(wish)}`}
          onChange={(e) => void changePriority(e.target.checked)}
        />
        <span>Priority</span>
      </label>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  )
}
