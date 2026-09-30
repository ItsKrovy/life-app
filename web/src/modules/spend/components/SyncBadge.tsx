import clsx from 'clsx'
import { Cloud, CloudOff, Loader2, RefreshCw, TriangleAlert } from 'lucide-react'
import { useSyncState } from '../hooks/useFinance'
import type { SyncStatus } from '../types'

const labels: Record<SyncStatus, string> = {
  local: 'Local only',
  offline: 'Offline',
  syncing: 'Syncing…',
  synced: 'Cloud synced',
  error: 'Sync error',
  conflict: 'Choose which copy',
}

export function SyncBadge() {
  const { status, error } = useSyncState()
  const label = labels[status]

  return (
    <div
      className={clsx('sync-badge', `status-${status}`)}
      title={error ?? label}
    >
      {status === 'syncing' ? (
        <Loader2 size={14} className="spin" />
      ) : status === 'synced' ? (
        <Cloud size={14} />
      ) : status === 'conflict' ? (
        <TriangleAlert size={14} />
      ) : status === 'error' || status === 'offline' ? (
        <CloudOff size={14} />
      ) : (
        <RefreshCw size={14} />
      )}
      <span>{label}</span>
    </div>
  )
}
