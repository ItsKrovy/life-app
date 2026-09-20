import clsx from 'clsx'
import type { ReactNode } from 'react'
import { usePersistedValue } from '../hooks/usePersistedValue'

export interface DashboardTab {
  id: string
  label: string
  extra?: ReactNode
  content: ReactNode
}

interface DashboardTabsProps {
  tabs: DashboardTab[]
  storageKey?: string
  ariaLabel?: string
  className?: string
}

export function DashboardTabs({
  tabs,
  storageKey = 'dashboard-tab',
  ariaLabel = 'Dashboard panels',
  className,
}: DashboardTabsProps) {
  const domId = storageKey.replace(/[^a-zA-Z0-9-_]/g, '-')
  const ids = tabs.map((tab) => tab.id)
  const [active, setActive] = usePersistedValue(
    storageKey,
    tabs[0]?.id ?? '',
    ids,
  )
  const current = tabs.find((tab) => tab.id === active) ?? tabs[0]
  if (!current) return null

  return (
    <section className={clsx('card dashboard-tabs-card', className)}>
      <div className="dashboard-tabs" role="tablist" aria-label={ariaLabel}>
        {tabs.map((tab) => {
          const selected = tab.id === current.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`${domId}-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`${domId}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              className={clsx('dashboard-tab', selected && 'active')}
              onClick={() => setActive(tab.id)}
            >
              {tab.label}
            </button>
          )
        })}
      </div>
      <div
        role="tabpanel"
        id={`${domId}-panel-${current.id}`}
        aria-labelledby={`${domId}-tab-${current.id}`}
        className="dashboard-tab-panel"
      >
        {current.extra && (
          <div className="dashboard-tab-extra">{current.extra}</div>
        )}
        {current.content}
      </div>
    </section>
  )
}
