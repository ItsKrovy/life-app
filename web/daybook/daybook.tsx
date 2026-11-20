import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { ArrowRight, Command, LockKeyhole, Moon, NotebookPen, Plus, Search, Sun, Wallet, WifiOff } from 'lucide-react'
import { categoryNames, clockMinute, fastHistory, initialFast, initialFilmStates, initialTransactions, isPlanned, primarySpaces, spaces, type Fast, type Film, type Space, type Transaction } from './model'
import { EmptyState, Modal } from './primitives'
import { Today } from './today'
import { Money } from './money'
import { Fasting } from './fasting'
import { Cinema, FilmDetails } from './cinema'
import { Index, Notes, Planned, Preferences, type Note } from './index-space'
import mark from './life.svg'

type Panel = { kind: 'find' | 'capture' | 'expense' | 'note' | 'end-fast' } | { kind: 'film'; film: Film }
type Theme = 'light' | 'dark' | 'system'
const subscribe = (callback: () => void) => { window.addEventListener('hashchange', callback); return () => window.removeEventListener('hashchange', callback) }
const getSpace = () => spaces.find(space => `#${space.id}` === window.location.hash)?.id ?? 'today'

function SearchPanel({ go }: { go: (space: Space) => void }) {
  const [query, setQuery] = useState('')
  const items = spaces.filter(space => `${space.name} ${space.label}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <><label className="search-field"><Search size={19} /><input data-initial-focus type="search" placeholder="Search workspaces…" aria-label="Search workspaces" value={query} onChange={event => setQuery(event.target.value)} /></label>
    <div className="modal-list">{items.length ? items.map(({ id, name, label, icon: Icon }) => <button key={id} className="modal-row" type="button" onClick={() => go(id)}><Icon size={19} /><span><b>{name}</b><small>{label}</small></span><ArrowRight size={16} /></button>) : <EmptyState>No workspaces match that search.</EmptyState>}</div>
  </>
}

function ExpenseForm({ add, elapsed }: { add: (value: Transaction) => void; elapsed: number }) {
  const [error, setError] = useState('')
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const title = String(data.get('title')).trim()
    const amount = Number(data.get('amount'))
    if (!title || !Number.isFinite(amount) || amount <= 0 || amount > 10000000) { setError('Enter a description and an amount from ₮0.01 to ₮10,000,000.'); return }
    add({ id: crypto.randomUUID(), title, amount, category: String(data.get('category')), kind: 'Expense', day: 21, minute: clockMinute(elapsed) })
  }
  return <form className="modal-form" onSubmit={submit}>
    <label>Description<input data-initial-focus name="title" required maxLength={70} placeholder="e.g. Lunch at the market" /></label>
    <label>Amount (₮)<input name="amount" required type="number" min="0.01" max="10000000" step="0.01" inputMode="decimal" placeholder="0.00" /></label>
    <label>Category<select name="category">{categoryNames.map(name => <option key={name}>{name}</option>)}</select></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="solid-button" type="submit"><Plus size={17} /> Log expense</button>
  </form>
}

function NoteForm({ add }: { add: (value: Note) => void }) {
  const [body, setBody] = useState('')
  return <form className="modal-form" onSubmit={event => { event.preventDefault(); if (body.trim()) add({ id: crypto.randomUUID(), body: body.trim() }) }}>
    <label>Note<textarea data-initial-focus rows={5} value={body} maxLength={3000} onChange={event => setBody(event.target.value)} placeholder="What do you want to remember?" required /></label>
    <button className="solid-button" type="submit" disabled={!body.trim()}>Save note</button>
  </form>
}

export function Daybook() {
  const space = useSyncExternalStore(subscribe, getSpace)
  const [theme, setTheme] = useState<Theme>('system')
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const dark = theme === 'dark' || (theme === 'system' && systemDark)
  const [online, setOnline] = useState(navigator.onLine)
  const [zero] = useState(Date.now)
  const [elapsed, setElapsed] = useState(0)
  const [transactions, setTransactions] = useState(initialTransactions)
  const [paid, setPaid] = useState<string[]>([])
  const [fast, setFast] = useState<Fast | null>(initialFast)
  const [sessions, setSessions] = useState(fastHistory)
  const [watchlist, setWatchlist] = useState(initialFilmStates)
  const [notes, setNotes] = useState<Note[]>([{ id: 'sample', body: 'Pick up the repaired camera before Saturday. Bring the old lens to check the mount.' }])
  const [panel, setPanel] = useState<Panel | null>(null)
  const [notice, setNotice] = useState('')
  const main = useRef<HTMLElement>(null)
  const previousSpace = useRef(space)
  const opener = useRef<HTMLElement | null>(null)

  function open(next: Panel) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setPanel(next)
  }
  const close = () => setPanel(null)
  const say = (text: string) => setNotice(text)
  const go = (target: Space) => { close(); window.location.hash = target }

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const change = () => setSystemDark(media.matches)
    const connectivity = () => setOnline(navigator.onLine)
    media.addEventListener('change', change)
    window.addEventListener('online', connectivity)
    window.addEventListener('offline', connectivity)
    const tick = () => setElapsed(Math.floor((Date.now() - zero) / 1000))
    const id = window.setInterval(tick, 1000)
    return () => { media.removeEventListener('change', change); window.removeEventListener('online', connectivity); window.removeEventListener('offline', connectivity); window.clearInterval(id) }
  }, [zero])

  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light' }, [dark])
  useEffect(() => {
    if (space !== previousSpace.current) { previousSpace.current = space; window.scrollTo(0, 0); main.current?.focus({ preventScroll: true }) }
    document.title = `Life — ${spaces.find(item => item.id === space)?.name ?? 'The Daybook'}`
  }, [space])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setPanel({ kind: 'find' }) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!notice) return
    const id = window.setTimeout(() => setNotice(''), 3800)
    return () => window.clearTimeout(id)
  }, [notice])

  function nav(label: string) {
    return <nav className="workspace-nav" aria-label={label}>{primarySpaces.map(({ id, name, icon: Icon }) => <a key={id} href={`#${id}`} aria-current={space === id || (id === 'money' && (space === 'bills' || space === 'transactions')) ? 'page' : undefined}><Icon size={17} strokeWidth={1.65} aria-hidden="true" /><span>{name}</span></a>)}</nav>
  }
  const expense = () => open({ kind: 'expense' })
  const note = () => open({ kind: 'note' })
  const modalProps = { close, restoreFocus: () => { if (opener.current?.isConnected) opener.current.focus(); else main.current?.focus({ preventScroll: true }) } }

  return <>
    <a className="skip-link" href="#workspace" onClick={event => { event.preventDefault(); main.current?.focus() }}>Skip to content</a>
    <div className="site-header"><header className="header-inner">
      <a className="brand" href="#today" aria-label="Life home"><img src={mark} alt="" width="30" height="30" /> <span>life<span>.</span></span></a>
      {nav('Workspaces')}
      <div className="header-actions">
        <button className="find-button" type="button" aria-label="Find a workspace" aria-keyshortcuts="Meta+K Control+K" onClick={() => open({ kind: 'find' })}><Search size={16} /><span>Find</span><kbd><Command size={11} /> K</kbd></button>
        <button className="icon-button theme-button" type="button" aria-label={dark ? 'Use light theme' : 'Use dark theme'} onClick={() => setTheme(dark ? 'light' : 'dark')}>{dark ? <Sun size={18} /> : <Moon size={18} />}</button>
        <button className="quick-button" type="button" aria-label="Quick capture" onClick={() => open({ kind: 'capture' })}><Plus size={19} /></button>
      </div>
    </header></div>
    {!online && <div className="offline-banner" role="status"><WifiOff size={15} /> Offline · The demo continues to work in this tab.</div>}
    <main className="canvas" id="workspace" ref={main} tabIndex={-1}>
      {space === 'today' && <Today transactions={transactions} paid={paid} elapsed={elapsed} fast={fast} watchlist={watchlist} onExpense={expense} onNote={note} />}
      {(space === 'money' || space === 'bills' || space === 'transactions') && <Money view={space} transactions={transactions} paid={paid} onExpense={expense} toggleBill={id => { const wasPaid = paid.includes(id); setPaid(current => wasPaid ? current.filter(value => value !== id) : [...current, id]); say(wasPaid ? 'Bill marked unpaid.' : 'Bill marked paid.') }} />}
      {space === 'fasting' && <Fasting elapsed={elapsed} fast={fast} sessions={sessions} start={goal => { setFast({ start: elapsed, goal }); say('Fasting session started.') }} end={() => open({ kind: 'end-fast' })} />}
      {space === 'cinema' && <Cinema watchlist={watchlist} onFilm={film => open({ kind: 'film', film })} />}
      {space === 'index' && <Index />}
      {space === 'notes' && <Notes notes={notes} onNote={note} />}
      {space === 'settings' && <Preferences theme={theme} setTheme={setTheme} />}
      {isPlanned(space) && <Planned space={space} />}
      <footer className="site-footer"><span><LockKeyhole size={13} aria-hidden="true" /> Life Daybook <i /> Design preview</span><span>Synthetic data · Changes reset on reload</span></footer>
    </main>
    <div className="mobile-nav">{nav('Mobile workspaces')}</div>
    <div className="notices" role="status" aria-live="polite">{notice && <span>{notice}</span>}</div>
    {panel?.kind === 'find' && <Modal key="find" {...modalProps} title="Go to workspace" description="Find a workspace by name or activity."><SearchPanel go={go} /></Modal>}
    {panel?.kind === 'capture' && <Modal key="capture" {...modalProps} title="Quick capture" description="Add something to today without leaving this workspace."><div className="modal-list"><button className="modal-row" type="button" onClick={() => setPanel({ kind: 'expense' })}><Wallet size={20} /><span><b>Log an expense</b><small>Update today’s spending room</small></span><ArrowRight size={16} /></button><button className="modal-row" type="button" onClick={() => setPanel({ kind: 'note' })}><NotebookPen size={20} /><span><b>Write a note</b><small>Save a thought for later</small></span><ArrowRight size={16} /></button></div></Modal>}
    {panel?.kind === 'expense' && <Modal key="expense" {...modalProps} title="Log an expense" description="Recorded against Wednesday, 21 October in this demo."><ExpenseForm elapsed={elapsed} add={value => { setTransactions(current => [value, ...current]); close(); say('Expense logged. Spending room updated.') }} /></Modal>}
    {panel?.kind === 'note' && <Modal key="note" {...modalProps} title="Write a note" description="Your note stays in this demo tab."><NoteForm add={value => { setNotes(current => [value, ...current]); close(); say('Note added.') }} /></Modal>}
    {panel?.kind === 'end-fast' && fast && <Modal key="end-fast" {...modalProps} title="End this fast?" description="This stops the timer and adds the elapsed time to your session history."><div className="modal-actions"><button className="quiet-button" type="button" onClick={close}>Keep going</button><button className="solid-button" type="button" onClick={() => { setSessions(current => [{ id: crypto.randomUUID(), date: '21 October', seconds: elapsed - fast.start, goal: fast.goal }, ...current]); setFast(null); close(); say('Session added to history.') }}>End session</button></div></Modal>}
    {panel?.kind === 'film' && <Modal key={panel.film.id} {...modalProps} title={panel.film.title} description={`${panel.film.format} · ${panel.film.year} · ${panel.film.length} · ${panel.film.origin}`}><FilmDetails film={panel.film} state={watchlist[panel.film.id]} setState={state => { const id = panel.film.id; setWatchlist(current => ({ ...current, [id]: state })); say(state === 'watched' ? 'Marked as watched.' : state === 'queue' ? 'Added to your queue.' : 'Removed from your watchlist.') }} /></Modal>}
  </>
}
