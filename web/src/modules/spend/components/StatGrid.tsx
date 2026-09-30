import clsx from 'clsx'
import type { ReactNode } from 'react'
import { Collapsible } from './Collapsible'

interface StatGridProps {
  children: ReactNode
  /** Compact numbers shown after the grid is collapsed. */
  summary?: ReactNode
  storageKey?: string
  collapsible?: boolean
}

export function StatChip({
  label,
  value,
  className,
}: {
  label: string
  value: string
  className?: string
}) {
  return (
    <span className={clsx('stat-grid-chip', className)}>
      <span>{label}</span>
      <strong>{value}</strong>
    </span>
  )
}

export function StatGrid({
  children,
  summary,
  storageKey = 'stat-grid-open',
  collapsible = true,
}: StatGridProps) {
  const grid = <div className="stat-grid">{children}</div>

  if (!collapsible) return grid

  return (
    <Collapsible
      storageKey={storageKey}
      className="stat-grid-wrap"
      header={
        <div className="stat-grid-summary">
          <span className="stat-grid-summary-label">Overview</span>
          {summary && (
            <div className="stat-grid-summary-detail">{summary}</div>
          )}
        </div>
      }
    >
      {grid}
    </Collapsible>
  )
}
