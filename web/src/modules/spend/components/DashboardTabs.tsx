import clsx from 'clsx'
import { Activity, type ReactNode } from 'react'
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
              onKeyDown={(event) => {
                const index = tabs.findIndex((item) => item.id === current.id)
                const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
                  : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
                  : event.key === 'Home' ? 0
                  : event.key === 'End' ? tabs.length - 1 : -1
                if (next < 0) return
                event.preventDefault()
                setActive(tabs[next].id)
                document.getElementById(`${domId}-tab-${tabs[next].id}`)?.focus()
              }}
            >
              {tab.label}
            </button>
          )
        })}
      </div>
      {tabs.map((tab) => (
        <Activity key={tab.id} mode={tab.id === current.id ? 'visible' : 'hidden'}>
          <div
            role="tabpanel"
            id={`${domId}-panel-${tab.id}`}
            aria-labelledby={`${domId}-tab-${tab.id}`}
            className="dashboard-tab-panel"
          >
            {tab.extra && <div className="dashboard-tab-extra">{tab.extra}</div>}
            {tab.content}
          </div>
        </Activity>
      ))}
    </section>
  )
}
