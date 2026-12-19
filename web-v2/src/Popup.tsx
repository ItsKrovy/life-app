import { useState, type FormEvent, type ReactNode } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Command } from 'cmdk'
import { XIcon, MagnifyingGlassIcon, PlusIcon } from '@phosphor-icons/react'
import { useDemo, type Modal } from './context'
import { allPages, pages, navigate } from './navigation'
import {
  balance,
  categories,
  dateAt,
  dateLabel,
  id,
  money,
  remaining,
  seed,
  timeNow,
  upcoming,
  type Category,
  type Model,
} from './model'
import { BillRow } from './Rows'

function Search() {
  const { open, data } = useDemo()
  return (
    <Command label="Хайх">
      <div className="search-field">
        <MagnifyingGlassIcon size={20} />
        <Command.Input placeholder="Хуудас, гүйлгээ хайх…" />
      </div>
      <Command.List>
        <Command.Empty>Илэрц олдсонгүй.</Command.Empty>
        <Command.Item onSelect={() => open({ kind: 'entry' })}>
          <PlusIcon /> Зарлага нэмэх
        </Command.Item>
        {allPages.map((page) => {
          const { title, icon: Icon } = pages[page]
          return (
            <Command.Item
              key={page}
              keywords={[page]}
              onSelect={() => {
                open(null)
                navigate(page)
              }}
            >
              <Icon size={19} />
              {title}
            </Command.Item>
          )
        })}
        <Command.Group heading="Гүйлгээ">
          {data.entries.map((e) => (
            <Command.Item
              key={e.id}
              value={e.id}
              keywords={[e.title, e.category]}
              onSelect={() => open({ kind: 'entry', entry: e })}
            >
              {e.title}
              <small>{dateLabel(data.today, e.day)}</small>
            </Command.Item>
          ))}
        </Command.Group>
      </Command.List>
    </Command>
  )
}

function editorTitle(modal: Modal) {
  switch (modal.kind) {
    case 'entry':
      return modal.entry ? 'Гүйлгээний дэлгэрэнгүй' : 'Гүйлгээ нэмэх'
    case 'note':
      return (modal.movie ? 'Кино' : 'Тэмдэглэл') + (modal.note ? ' засах' : ' нэмэх')
    case 'budget':
      return 'Өдрийн төсөв засах'
    case 'bill':
      return 'Төлбөр нэмэх'
    case 'goal':
      return 'Зорилго нэмэх'
    case 'loan':
      return 'Зээл нэмэх'
    case 'pay':
      return modal.loan ? 'Зээл төлөх' : 'Төлбөр төлөх'
    case 'save':
      return 'Хуримтлалд нэмэх'
    case 'reset':
      return 'Жишээ өгөгдлийг сэргээх үү?'
    case 'search':
      return 'Хайх'
    case 'menu':
      return 'Цэс'
    case 'inbox':
      return 'Мэдэгдэл'
  }
}

function Editor({ modal }: { modal: Modal }) {
  const { data, update, open } = useDemo()
  const [error, setError] = useState('')
  const entry = modal.kind === 'entry' ? modal.entry : undefined
  const [income, setIncome] = useState(entry?.category === 'Орлого')
  const due =
    modal.kind === 'pay'
      ? remaining(data, modal.item)
      : modal.kind === 'save'
        ? modal.goal.target - modal.goal.saved
        : undefined
  const note = modal.kind === 'note' ? modal.note : undefined

  function finish(patch: Partial<Model>, message = 'Хадгаллаа') {
    update(patch, message)
    open(null)
  }
  function remove() {
    if (modal.kind === 'note') {
      const key = modal.movie ? 'movies' : 'notes'
      finish({ [key]: data[key].filter((n) => n.id !== note?.id) }, 'Устгалаа')
    } else if (entry) finish({ entries: data.entries.filter((e) => e.id !== entry.id) }, 'Гүйлгээг устгалаа')
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') ?? '').trim()
    if (form.has('name') && !name) {
      setError('Нэр оруулна уу.')
      return
    }
    const amount = Number(form.get('amount'))
    const key = id()
    switch (modal.kind) {
      case 'reset':
        finish(seed(), 'Жишээ өгөгдлийг сэргээсэн')
        navigate('home')
        return
      case 'budget':
        return finish({ limit: amount })
      case 'note': {
        const section = modal.movie ? 'movies' : 'notes'
        const list = data[section]
        return finish({
          [section]: note
            ? list.map((n) => (n.id === note.id ? { ...n, text: name } : n))
            : [{ id: key, text: name, done: false }, ...list],
        })
      }
      case 'goal':
        return finish({ goals: [{ id: key, name, saved: 0, target: amount }, ...data.goals] })
      case 'bill':
      case 'loan': {
        const section = modal.kind === 'loan' ? 'loans' : 'bills'
        const offset = (Date.parse(String(form.get('due'))) - dateAt(data.today).valueOf()) / 86400000
        return finish({ [section]: [...data[section], { id: key, name, amount, due: offset }] })
      }
      case 'entry': {
        const record = {
          id: entry?.id ?? key,
          day: entry?.day ?? 0,
          time: entry?.time ?? timeNow(),
          title: name,
          category: income ? ('Орлого' as const) : (form.get('category') as Category),
          amount: income ? amount : -amount,
        }
        return finish({
          entries: entry
            ? data.entries.map((e) => (e.id === entry.id ? record : e))
            : [record, ...data.entries],
        })
      }
      case 'pay':
      case 'save': {
        if (amount > balance(data)) {
          setError('Дансны үлдэгдэл хүрэлцэхгүй байна.')
          return
        }
        const target = modal.kind === 'pay' ? modal.item : modal.goal
        const category = modal.kind === 'save' ? 'Хуримтлал' : modal.loan ? 'Зээл' : 'Төлбөр'
        return finish({
          entries: [
            {
              id: key,
              day: 0,
              time: timeNow(),
              title: target.name,
              category,
              amount: -amount,
              target: target.id,
            },
            ...data.entries,
          ],
        })
      }
    }
  }
  if (modal.kind === 'search') return <Search />
  if (modal.kind === 'inbox')
    return (
      <div className="stack">
        <p>Ойрын 7 хоногт төлөх төлбөрүүд</p>
        <div>
          {upcoming(data)
            .filter((b) => b.due <= 7)
            .map((item) => (
              <BillRow key={item.id} item={item} />
            ))}
          {!upcoming(data).some((b) => b.due <= 7) && <p className="empty">Төлөх зүйл алга.</p>}
        </div>
        {!data.read && (
          <button className="secondary" onClick={() => finish({ read: true }, 'Уншсанаар тэмдэглэлээ')}>
            Уншсанаар тэмдэглэх
          </button>
        )}
      </div>
    )
  if (entry?.target)
    return (
      <div className="stack">
        <h2>{entry.title}</h2>
        <p>
          {entry.category} · {dateLabel(data.today, entry.day)} · {entry.time}
        </p>
        <strong className="large">{money(entry.amount)}</strong>
        <button className="secondary" onClick={remove}>
          Гүйлгээг буцаах
        </button>
      </div>
    )

  return (
    <form className="stack" onSubmit={submit} onChange={() => setError('')}>
      {modal.kind === 'reset' && <p>Энэ табд хийсэн өөрчлөлтийг арилгаж, анхны жишээг сэргээнэ.</p>}
      {modal.kind === 'entry' && (
        <div className="switcher">
          <button type="button" aria-pressed={!income} onClick={() => setIncome(false)}>
            Зарлага
          </button>
          <button type="button" aria-pressed={income} onClick={() => setIncome(true)}>
            Орлого
          </button>
        </div>
      )}
      {modal.kind === 'pay' && (
        <p>
          {modal.item.name} · {money(due!)}
        </p>
      )}
      {modal.kind === 'save' && (
        <p>
          {modal.goal.name} · Дутуу {money(due!)}
        </p>
      )}
      {!['reset', 'note'].includes(modal.kind) && (
        <label>
          {modal.kind === 'budget' ? 'Өдрийн хязгаар' : 'Дүн'} (₮)
          <input
            name="amount"
            type="number"
            inputMode="numeric"
            placeholder="0"
            min="1"
            max={due ?? 999999999}
            step="1"
            defaultValue={
              entry
                ? Math.abs(entry.amount)
                : modal.kind === 'budget'
                  ? data.limit
                  : modal.kind === 'pay'
                    ? due
                    : undefined
            }
            required
          />
        </label>
      )}
      {['entry', 'note', 'goal', 'bill', 'loan'].includes(modal.kind) && (
        <label>
          {modal.kind === 'note' && !modal.movie ? 'Тэмдэглэл' : 'Нэр'}
          <input
            name="name"
            placeholder={modal.kind === 'entry' ? 'Жишээ нь, өдрийн хоол' : 'Нэр оруулах'}
            defaultValue={entry?.title ?? note?.text}
            maxLength={modal.kind === 'note' ? 250 : 60}
            required
          />
        </label>
      )}
      {modal.kind === 'entry' && !income && (
        <label>
          Ангилал
          <select name="category" defaultValue={entry?.category}>
            {categories.map((cat) => (
              <option key={cat}>{cat}</option>
            ))}
          </select>
        </label>
      )}
      {(modal.kind === 'bill' || modal.kind === 'loan') && (
        <label>
          Төлөх өдөр
          <input
            type="date"
            name="due"
            required
            min={data.today}
            max="9999-12-31"
            defaultValue={data.today}
          />
        </label>
      )}
      {error && <div role="alert">{error}</div>}
      <div className="form-buttons">
        {(entry || note) && (
          <button type="button" className="danger" onClick={remove}>
            Устгах
          </button>
        )}
        <Dialog.Close className="secondary">Болих</Dialog.Close>
        <button className="primary" type="submit">
          {modal.kind === 'reset' ? 'Сэргээх' : modal.kind === 'pay' ? 'Төлөх' : 'Хадгалах'}
        </button>
      </div>
    </form>
  )
}

export default function Popup({ modal, menu }: { modal: Modal; menu: ReactNode }) {
  const { open } = useDemo()
  const nav = modal.kind === 'menu'
  return (
    <Dialog.Root
      open
      onOpenChange={(value) => {
        if (!value) open(null)
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" />
        <Dialog.Popup
          className={nav ? 'drawer' : 'popup'}
          initialFocus={() => document.querySelector<HTMLElement>('[role=dialog] input') ?? true}
        >
          <div className="panel-head">
            <Dialog.Title className={nav ? 'sr-only' : ''}>{editorTitle(modal)}</Dialog.Title>
            <Dialog.Close className="icon" aria-label="Хаах">
              <XIcon size={20} />
            </Dialog.Close>
          </div>
          {nav ? menu : <Editor modal={modal} />}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
