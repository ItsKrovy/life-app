import { ArrowUpRight, LockKeyhole, Plus } from 'lucide-react'
import { useState } from 'react'
import { isPlanned, spaces, type PlannedSpace } from './model'
import { EmptyState, PageTitle, TextLink } from './primitives'

const indexGroups = [
  { title: 'Daily life', ids: ['today', 'fasting', 'notes', 'korean', 'utilities'] },
  { title: 'Money', ids: ['money', 'transactions', 'bills', 'savings'] },
  { title: 'Free time & settings', ids: ['cinema', 'gaming', 'settings'] },
]

export function Index() {
  return <>
    <PageTitle number="05" label="Workspace directory" title="Index" description="A place for every part of Life." />
    <div className="index-directory">{indexGroups.map(group => <section key={group.title} aria-label={group.title}>
      <h2 className="editorial-heading">{group.title}</h2>
      <ul>{group.ids.map(id => {
        const space = spaces.find(item => item.id === id)
        if (!space) return null
        const { icon: Icon } = space
        return <li key={id}><a className="index-row" href={`#${id}`}><Icon size={18} /><span><b>{space.name}</b><small>{space.label}</small>{isPlanned(space.id) && <small className="planned-label">Production only</small>}</span><ArrowUpRight size={15} /></a></li>
      })}</ul>
    </section>)}</div>
  </>
}

export type Note = { id: string; body: string }
export function Notes({ notes, onNote }: { notes: Note[]; onNote: () => void }) {
  const [query, setQuery] = useState('')
  const visible = notes.filter(note => note.body.toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <PageTitle number="06" label="Scratchpad" title="Notes" description="Thoughts captured in this demo tab." action={<button className="solid-button" type="button" onClick={onNote}><Plus size={17} /> New note</button>} />
    <section className="notebook" aria-label="Saved notes"><label className="filter-search"><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a note…" aria-label="Find a note" /></label>
      {visible.length ? <ol>{visible.map(note => <li key={note.id}>{note.body}</li>)}</ol> : <EmptyState>{query ? 'No notes match that search.' : 'No notes captured yet.'}</EmptyState>}
    </section>
  </>
}

export function Preferences({ theme, setTheme }: { theme: 'light' | 'dark' | 'system'; setTheme: (theme: 'light' | 'dark' | 'system') => void }) {
  return <>
    <PageTitle number="07" label="Control center" title="Settings" description="Appearance and data boundaries for this prototype." />
    <div className="preferences"><section aria-label="Appearance"><h2 className="editorial-heading">Appearance</h2><p>Choose how Daybook looks in this tab.</p><div className="filter-row" aria-label="Theme">{(['system', 'light', 'dark'] as const).map(value => <button key={value} type="button" aria-pressed={theme === value} onClick={() => setTheme(value)}>{value[0].toUpperCase() + value.slice(1)}</button>)}</div></section>
      <section aria-label="Data boundaries"><h2 className="editorial-heading">Data & sync</h2><p><LockKeyhole size={15} /> Synthetic data only. This preview is not connected to authentication, cloud storage or device sync. Demo changes reset on reload.</p></section></div>
  </>
}

export function Planned({ space }: { space: PlannedSpace }) {
  const entry = spaces.find(item => item.id === space)!
  return <>
    <PageTitle number="—" label="Existing workspace" title={entry.name} description={entry.label} />
    <section className="production-note" aria-label="Prototype scope"><p className="eyebrow">Production only</p><h2 className="editorial-heading">Not connected to Daybook</h2><p>This workspace remains available in the existing Life app at <code>{entry.href}</code>. It is listed here to show where it belongs in the new navigation.</p><TextLink to="index">Back to workspace index</TextLink></section>
  </>
}
