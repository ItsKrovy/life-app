import clsx from 'clsx'
import {
  isTrackingEnabled,
  resolveOverspendMode,
  type OverspendMode,
} from '../types'
import { useSettings, useUpdateSettings } from '../hooks/useFinance'

export function SpendToggles({ compact = false }: { compact?: boolean }) {
  const { data: settings } = useSettings()
  const update = useUpdateSettings()
  const tracking = isTrackingEnabled(settings)
  const mode = resolveOverspendMode(settings)
  const pending = update.isPending

  function patch(partial: {
    trackingEnabled?: boolean
    overspendMode?: OverspendMode
  }) {
    void update.mutateAsync({
      ...(settings ?? { currency: 'MNT' }),
      trackingEnabled: partial.trackingEnabled ?? tracking,
      overspendMode: partial.overspendMode ?? mode,
    })
  }

  return (
    <div className={clsx('spend-toggles', compact && 'compact')}>
      <label className="tracking-switch-label">
        <span>Track expenses</span>
        <button
          type="button"
          role="switch"
          aria-checked={tracking}
          className={clsx('tracking-switch', tracking && 'on')}
          disabled={pending}
          onClick={() => patch({ trackingEnabled: !tracking })}
        >
          <span className="tracking-switch-knob" />
        </button>
      </label>
      <div className="overspend-mode" role="group" aria-label="Overspend mode">
        <button
          type="button"
          className={clsx('overspend-mode-btn', mode === 'recover' && 'active')}
          disabled={pending}
          onClick={() => patch({ overspendMode: 'recover' })}
        >
          Recover
        </button>
        <button
          type="button"
          className={clsx(
            'overspend-mode-btn',
            mode === 'recalculate' && 'active',
          )}
          disabled={pending}
          onClick={() => patch({ overspendMode: 'recalculate' })}
        >
          Lower limit
        </button>
      </div>
    </div>
  )
}

export function TrackingPausedBanner() {
  const { data: settings } = useSettings()
  if (isTrackingEnabled(settings)) return null
  return (
    <div className="tracking-paused-banner" role="status">
      Tracking is off — new expenses (SMS and this form) are ignored. Turn it
      on to record again. Starting a new cycle turns it on automatically.
    </div>
  )
}
