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
  const [aliases, setAliases] = useState((initial.quickCommandAliases ?? []).join('\n'))
  const [error, setError] = useState('')
  const pending = save.isPending || remove.isPending

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    try {
      await save.mutateAsync({ id: initial.id, label, emoji, color,
        smsRemarks: remarks.split('\n').map((remark) => remark.trim()).filter(Boolean),
        quickCommandAliases: aliases.split('\n').map((alias) => alias.trim()).filter(Boolean) })
      onSaved('Ангиллыг хадгаллаа. Утга нь таарсан шинэ SMS-ийн зарлагыг автоматаар ангилна.')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Ангиллыг хадгалж чадаагүй.')
    }
  }

  return (
    <form className="settings-form category-settings-editor" onSubmit={(event) => void submit(event)}>
      <div className="form-grid-2">
        <div className="form-row">
          <label htmlFor={`${id}-name`}>Ангиллын нэр</label>
          <input id={`${id}-name`} type="text" value={label} maxLength={60} required disabled={pending}
            placeholder="жишээлбэл, хүнсний бүтээгдэхүүн" onChange={(event) => setLabel(event.target.value)} />
        </div>
        <div className="category-settings-appearance">
          <div className="form-row">
            <label htmlFor={`${id}-icon`}>Дүрс</label>
            <input id={`${id}-icon`} type="text" value={emoji} maxLength={16} required disabled={pending}
              onChange={(event) => setEmoji(event.target.value)} />
          </div>
          <div className="form-row">
            <label htmlFor={`${id}-color`}>Өнгө</label>
            <input id={`${id}-color`} type="color" value={color} disabled={pending}
              onChange={(event) => setColor(event.target.value)} />
          </div>
        </div>
      </div>
      <label htmlFor={`${id}-remarks`}>SMS-ийн тохирох гүйлгээний утга</label>
      <textarea id={`${id}-remarks`} rows={4} value={remarks} disabled={pending}
        aria-describedby={`${id}-help`} placeholder={'NOMIN\nEMART'}
        onChange={(event) => setRemarks(event.target.value)} />
      <p id={`${id}-help`} className="form-hint">
        Мөр бүрт гүйлгээний утга эсвэл худалдааны газрын нэрийн хэсгийг бичнэ. Том, жижиг үсэг болон нэмэлт зайг үл харгалзана. Хамгийн урт тохирлыг ашиглана. Энэ дүрэм шинэ SMS зарлагад үйлчилнэ. Төлбөр, шилжүүлгийн бүртгэл хэвээр байна.
      </p>
      <label htmlFor={`${id}-aliases`}>Товч командын нэрүүд</label>
      <textarea id={`${id}-aliases`} rows={2} value={aliases} disabled={pending}
        aria-describedby={`${id}-aliases-help`} onChange={(event) => setAliases(event.target.value)} />
      <p id={`${id}-aliases-help`} className="form-hint">Зарлагын командад ашиглах нэрийг мөр бүрт бичнэ.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="btn-row">
        <button type="submit" className="btn primary" disabled={pending}><Save size={16} />{save.isPending ? 'Хадгалж байна…' : 'Ангиллыг хадгалах'}</button>
        <button type="button" className="btn ghost" disabled={pending} onClick={onDone}><X size={16} />Цуцлах</button>
        {!CATEGORIES.some((category) => category.id === initial.id) && initial.label && (
          <button type="button" className="btn danger" disabled={pending} onClick={() => {
            setError('')
            void remove.mutateAsync(initial.id).then(() => onSaved('Ангиллыг устгалаа.')).catch((error: unknown) =>
              setError(error instanceof Error ? error.message : 'Ангиллыг устгаж чадаагүй.'))
          }}><Trash2 size={16} />Хасах</button>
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
      <h2>Зарлагын ангиллууд</h2>
      <p className="muted settings-desc">Ангилуудыг өөрчлөх эсвэл өөрийнхөөрөө нэмэх. Оролцох зардлыг автоматаар ангилахын тулд банкныхаа SMS-ийн тэмдэглэлийг нэмнэ үү.</p>
      {message && <p role="status" className="form-success">{message}</p>}
      <ul className="category-settings-list">
        {categories.map((category) => (
          <li key={category.id}>
            <span className="expense-cat-icon" style={{ background: `${category.color}22`, color: category.color }}>{category.emoji}</span>
            <div><strong>{category.label}</strong><span className="muted">{category.smsRemarks?.length ? category.smsRemarks.join(' · ') : 'SMS тэмдэглэл байхгүй'}</span></div>
            <button type="button" className="icon-btn" aria-label={`Засах ${category.label}`} disabled={Boolean(editing)}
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
        }}><Plus size={16} />Ангилал нэмэх</button>
      )}
    </section>
  )
}
