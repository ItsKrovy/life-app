import { Plus, Pencil, Save, Trash2, X } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { useDeleteCategory, useSaveCategory, useSettings } from '../hooks/useFinance'
import { CATEGORIES, getSpendCategories, type Category } from '../types'

function CategoryEditor({ initial, onDone, onSaved }: { initial: Category; onDone: () => void; onSaved: (message: string) => void }) {
  const save = useSaveCategory()
  const remove = useDeleteCategory()
  const id = useId()
  const [label, setLabel] = useState(initial.label)
  const [emoji, setEmoji] = useState(initial.emoji)
  const [color, setColor] = useState(initial.color)
  const [remarks, setRemarks] = useState((initial.smsRemarks ?? []).join('\n'))
  const [error, setError] = useState('')
  const pending = save.isPending || remove.isPending

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    try {
      await save.mutateAsync({ id: initial.id, label, emoji, color,
        smsRemarks: remarks.split('\n').map((remark) => remark.trim()).filter(Boolean) })
      onSaved('Category saved. New matching SMS expenses will use it automatically.')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not save category.')
    }
  }

  return (
    <form className="settings-form category-settings-editor" onSubmit={(event) => void submit(event)}>
      <div className="form-grid-2">
        <div className="form-row">
          <label htmlFor={`${id}-name`}>Category name</label>
          <input id={`${id}-name`} type="text" value={label} maxLength={60} required disabled={pending}
            placeholder="e.g. Groceries" onChange={(event) => setLabel(event.target.value)} />
        </div>
        <div className="category-settings-appearance">
          <div className="form-row">
            <label htmlFor={`${id}-icon`}>Icon</label>
            <input id={`${id}-icon`} type="text" value={emoji} maxLength={16} required disabled={pending}
              onChange={(event) => setEmoji(event.target.value)} />
          </div>
          <div className="form-row">
            <label htmlFor={`${id}-color`}>Color</label>
            <input id={`${id}-color`} type="color" value={color} disabled={pending}
              onChange={(event) => setColor(event.target.value)} />
          </div>
        </div>
      </div>
      <label htmlFor={`${id}-remarks`}>SMS remarks to match</label>
      <textarea id={`${id}-remarks`} rows={4} value={remarks} disabled={pending}
        aria-describedby={`${id}-help`} placeholder={'NOMIN\nEMART'}
        onChange={(event) => setRemarks(event.target.value)} />
      <p id={`${id}-help`} className="form-hint">
        One remark or merchant fragment per line. Matches any part of the SMS remarks, ignoring case and extra spaces.
        The longest match wins. Applies to new SMS expenses; bills and transfers keep their existing handling.
      </p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="btn-row">
        <button type="submit" className="btn primary" disabled={pending}><Save size={16} />{save.isPending ? 'Saving…' : 'Save category'}</button>
        <button type="button" className="btn ghost" disabled={pending} onClick={onDone}><X size={16} />Cancel</button>
        {!CATEGORIES.some((category) => category.id === initial.id) && initial.label && (
          <button type="button" className="btn danger" disabled={pending} onClick={() => {
            setError('')
            void remove.mutateAsync(initial.id).then(() => onSaved('Category removed.')).catch((error: unknown) =>
              setError(error instanceof Error ? error.message : 'Could not remove category.'))
          }}><Trash2 size={16} />Remove</button>
        )}
      </div>
    </form>
  )
}

export function CategorySettings() {
  const { data: settings } = useSettings()
  const [editing, setEditing] = useState<Category | null>(null)
  const [message, setMessage] = useState('')
  const categories = getSpendCategories(settings)
  return (
    <section className="card category-settings">
      <h2>Expense categories</h2>
      <p className="muted settings-desc">Rename categories or add your own. Add the remarks from your bank SMS to categorize incoming expenses automatically.</p>
      {message && <p role="status" className="form-success">{message}</p>}
      <ul className="category-settings-list">
        {categories.map((category) => (
          <li key={category.id}>
            <span className="expense-cat-icon" style={{ background: `${category.color}22`, color: category.color }}>{category.emoji}</span>
            <div><strong>{category.label}</strong><span className="muted">{category.smsRemarks?.length ? category.smsRemarks.join(' · ') : 'No SMS remarks'}</span></div>
            <button type="button" className="icon-btn" aria-label={`Edit ${category.label}`} disabled={Boolean(editing)}
              onClick={() => { setMessage(''); setEditing(category) }}><Pencil size={16} /></button>
          </li>
        ))}
      </ul>
      {editing ? (
        <CategoryEditor key={editing.id} initial={editing} onDone={() => setEditing(null)}
          onSaved={(message) => { setMessage(message); setEditing(null) }} />
      ) : (
        <button type="button" className="btn secondary" onClick={() => {
          setMessage('')
          setEditing({ id: `category-${crypto.randomUUID()}`, label: '', emoji: '📦', color: '#64748b', smsRemarks: [] })
        }}><Plus size={16} />Add category</button>
      )}
    </section>
  )
}
