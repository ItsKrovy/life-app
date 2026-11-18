import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useRefreshBalance, useSettings } from '../hooks/useFinance'

export function RefreshBalanceButton({
  className = 'btn secondary',
}: {
  className?: string
}) {
  const refresh = useRefreshBalance()
  const { data: settings } = useSettings()
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const sender = settings?.smsSender?.trim()

  return (
    <div className="refresh-balance-wrap">
      <button
        type="button"
        className={className}
        disabled={refresh.isPending}
        onClick={() => {
          setError('')
          setNote('')
          void refresh
            .mutateAsync()
            .then(() => setNote('Requested the latest bank SMS from your phone. The balance updates when the receipt syncs.'))
            .catch((e: unknown) =>
              setError(e instanceof Error ? e.message : 'Refresh failed'),
            )
        }}
      >
        <RefreshCw size={16} className={refresh.isPending ? 'spin' : undefined} />
        {refresh.isPending ? 'Refreshing…' : 'Refresh balance'}
      </button>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {!error && refresh.isPending ? (
        <p className="muted form-hint">
          Asking the phone for the latest
          {sender ? ` ${sender}` : ' bank'} SMS…
        </p>
      ) : null}
      {!error && !refresh.isPending && note ? (
        <p className="muted form-hint" role="status">{note}</p>
      ) : null}
    </div>
  )
}
