import clsx from 'clsx'
import { Medal, Trophy } from 'lucide-react'
import {
  ACHIEVEMENT_CATEGORIES,
  type Achievement,
  type AchievementCategoryId,
} from '../lib/achievements'
import { Collapsible } from './Collapsible'
import { usePersistedValue } from '../hooks/usePersistedValue'

type Filter = 'all' | 'earned' | 'locked'

function Stars({ n }: { n: 1 | 2 | 3 }) {
  return (
    <span className="achievement-stars" aria-label={`${n} star${n === 1 ? '' : 's'}`}>
      {'★'.repeat(n)}
      {'☆'.repeat(3 - n)}
    </span>
  )
}

function AchievementCard({ item }: { item: Achievement }) {
  const secretLocked = Boolean(item.secret) && !item.earned
  return (
    <article
      className={clsx(
        'achievement',
        item.earned ? 'earned' : 'locked',
        item.secret && 'secret',
      )}
    >
      <div className="achievement-icon">
        {item.earned ? <Trophy size={16} /> : <Medal size={16} />}
      </div>
      <Stars n={item.stars} />
      <h3>{secretLocked ? '???' : item.title}</h3>
      <p>{secretLocked ? 'Secret challenge' : item.description}</p>
    </article>
  )
}

export function AchievementsPanel({
  achievements,
}: {
  achievements: Achievement[]
}) {
  const earned = achievements.filter((a) => a.earned)
  const [filter, setFilter] = usePersistedValue<Filter>(
    'spend-achievements-filter',
    'all',
    ['all', 'earned', 'locked'],
  )

  const visible = achievements.filter((item) => {
    if (filter === 'earned') return item.earned
    if (filter === 'locked') return !item.earned
    return true
  })

  const byCategory = new Map<AchievementCategoryId, Achievement[]>()
  for (const item of visible) {
    const list = byCategory.get(item.category)
    if (list) list.push(item)
    else byCategory.set(item.category, [item])
  }

  return (
    <section className="card">
      <div className="card-header">
        <h2>Achievements</h2>
        <span className="muted">
          {earned.length}/{achievements.length}
        </span>
      </div>
      <div className="achievement-toolbar" role="tablist" aria-label="Achievement filter">
        {(
          [
            ['all', 'All'],
            ['earned', 'Earned'],
            ['locked', 'Locked'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            className={clsx('achievement-filter', filter === id && 'active')}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {ACHIEVEMENT_CATEGORIES.map((category) => {
        const items = byCategory.get(category.id) ?? []
        if (items.length === 0) return null
        const earnedHere = achievements.filter(
          (a) => a.category === category.id && a.earned,
        ).length
        const totalHere = achievements.filter((a) => a.category === category.id).length
        const shown = [
          ...items.filter((a) => a.earned),
          ...items.filter((a) => !a.earned),
        ]
        return (
          <Collapsible
            key={category.id}
            storageKey={`spend-achievements-${category.id}`}
            className="achievement-category"
            defaultOpen={earnedHere > 0 || filter !== 'all'}
            header={
              <div className="achievement-category-head">
                <strong>{category.title}</strong>
                <span className="muted">
                  {earnedHere}/{totalHere}
                  <span className="highlight-sub"> · {category.blurb}</span>
                </span>
              </div>
            }
          >
            <div className="achievement-grid">
              {shown.map((item) => (
                <AchievementCard key={item.id} item={item} />
              ))}
            </div>
          </Collapsible>
        )
      })}
    </section>
  )
}
