import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BellIcon,
  CaretUpDownIcon,
  CloudSunIcon,
  ListIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  SidebarSimpleIcon,
} from '@phosphor-icons/react'
import { toast, Toaster } from 'sonner'
import { Context, type Modal, useDemo } from './context'
import { dateLabel, loadDemo, sessionKey, upcoming, weather } from './model'
import { activePage, pages, type Page } from './navigation'
import { Overview } from './Overview'
import { Workspace } from './Workspace'
import mark from '../../web/src/assets/life.svg'
import '@fontsource-variable/manrope'
import './styles.css'

const Popup = lazy(() => import('./Popup'))

function NavLink({ page }: { page: Page }) {
  const { data, open } = useDemo()
  const { title, icon: Icon } = pages[page]
  const selected = activePage() === page
  const due = page === 'bills' ? upcoming(data).filter((b) => b.due <= 7).length : 0
  return (
    <a
      className="nav-link"
      href={'#' + page}
      aria-current={selected ? 'page' : undefined}
      aria-label={title}
      title={title}
      onClick={() => open(null)}
    >
      <Icon size={21} weight={selected ? 'fill' : 'regular'} />
      <span>{title}</span>
      {due > 0 && <small>{due}</small>}
    </a>
  )
}

function Sidebar({ toggle, collapsed }: { toggle?: () => void; collapsed?: boolean }) {
  const { open } = useDemo()
  return (
    <aside className="sidebar">
      <div className="brand-line">
        <a className="brand" href="#home" aria-label="Life" onClick={() => open(null)}>
          <img src={mark} alt="" width="38" height="38" />
          <span>Life</span>
        </a>
        {toggle && (
          <button
            className="icon side-toggle"
            onClick={toggle}
            aria-label={collapsed ? 'Цэс дэлгэх' : 'Цэс хураах'}
          >
            <SidebarSimpleIcon size={20} />
          </button>
        )}
      </div>
      <nav aria-label="Үндсэн цэс">
        <NavLink page="home" />
        <h2>Санхүү</h2>
        <NavLink page="ledger" />
        <NavLink page="savings" />
        <NavLink page="bills" />
        <NavLink page="loans" />
        <NavLink page="report" />
        <h2>Хувийн</h2>
        <NavLink page="notes" />
        <NavLink page="fasting" />
        <NavLink page="movies" />
        <NavLink page="tools" />
      </nav>
      <div className="sidebar-bottom">
        <NavLink page="settings" />
        <a className="user" href="#settings" onClick={() => open(null)} aria-label="Тэмүүлэн · Демо горим">
          <span className="avatar">Т</span>
          <span>
            <b>Тэмүүлэн</b>
            <small>Демо горим</small>
          </span>
          <CaretUpDownIcon size={18} />
        </a>
      </div>
    </aside>
  )
}

function Header({ page }: { page: Page }) {
  const { data, open } = useDemo()
  return (
    <header className="page-top">
      <div className="top-title">
        <button className="icon mobile-menu" aria-label="Цэс нээх" onClick={() => open({ kind: 'menu' })}>
          <ListIcon size={25} />
        </button>
        <div>
          <h1>{page === 'home' ? 'Өдрийн тойм' : pages[page].title}</h1>
          <div className="today">
            {dateLabel(data.today, 0, true)}
            <a href="#tools" aria-label="Цаг агаар">
              <CloudSunIcon size={20} weight="duotone" />
              {weather(data.today)}°C
            </a>
            <a className="demo-link" href="#settings">
              Демо
            </a>
          </div>
        </div>
      </div>
      <div className="actions">
        <button className="search-button" aria-label="Хайх" onClick={() => open({ kind: 'search' })}>
          <MagnifyingGlassIcon size={19} />
          <span>Хайх</span>
          <kbd>Ctrl K</kbd>
        </button>
        <button className="icon bell" aria-label="Мэдэгдэл" onClick={() => open({ kind: 'inbox' })}>
          <BellIcon size={21} />
          {!data.read && <i />}
        </button>
        <button className="primary add" aria-label="Зарлага нэмэх" onClick={() => open({ kind: 'entry' })}>
          <PlusIcon weight="bold" size={18} />
          <span>Зарлага нэмэх</span>
        </button>
      </div>
    </header>
  )
}

function App() {
  const [data, setData] = useState(loadDemo)
  const [page, setPage] = useState<Page>(activePage)
  const [modal, open] = useState<Modal | null>(null)
  const [collapsed, collapse] = useState(false)
  function update(patch: Partial<typeof data>, feedback?: string) {
    setData((current) => ({ ...current, ...patch }))
    if (feedback) toast.success(feedback, { id: 'demo-action', duration: 2200 })
  }
  useEffect(() => {
    try {
      sessionStorage.setItem(sessionKey, JSON.stringify(data))
    } catch {
      /* In-memory mode. */
    }
    document.documentElement.dataset.theme = data.dark ? 'dark' : 'light'
  }, [data])
  useEffect(() => {
    const route = () => {
      open(null)
      setPage(activePage())
      window.scrollTo(0, 0)
    }
    const shortcuts = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        open((current) => (current ? current : { kind: 'search' }))
      }
    }
    window.addEventListener('hashchange', route)
    window.addEventListener('keydown', shortcuts)
    return () => {
      window.removeEventListener('hashchange', route)
      window.removeEventListener('keydown', shortcuts)
    }
  }, [])
  useEffect(() => {
    document.title = 'Life · ' + pages[page].title
  }, [page])
  return (
    <Context.Provider value={{ data, update, open }}>
      <div className={collapsed ? 'shell collapsed' : 'shell'}>
        <Sidebar toggle={() => collapse(!collapsed)} collapsed={collapsed} />
        <main>
          <Header page={page} />
          {page === 'home' ? <Overview /> : <Workspace page={page} key={page} />}
        </main>
      </div>
      {modal && (
        <Suspense fallback={null}>
          <Popup key={modal.kind} modal={modal} menu={<Sidebar />} />
        </Suspense>
      )}
      <Toaster position="bottom-center" theme={data.dark ? 'dark' : 'light'} />
    </Context.Provider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
