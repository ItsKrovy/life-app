import { useState } from 'react'
import {
  MoonIcon,
  PlusIcon,
  ArrowCounterClockwiseIcon,
  AirplaneTiltIcon,
  HouseIcon,
  ShieldCheckIcon,
  PiggyBankIcon,
} from '@phosphor-icons/react'
import { useDemo } from './context'
import { isSpending, money, paid, remaining, spending, total } from './model'
import type { Page } from './navigation'
import { Budget, SpendingChart } from './Overview'
import { BillRow, EntryRow, PanelTitle } from './Rows'
import { Fasting, Notes, Tools } from './Personal'

function Ledger() {
  const { data } = useDemo()
  const [query, search] = useState('')
  const [type, filter] = useState('Бүгд')
  const entries = data.entries.filter(
    (e) =>
      (e.title + ' ' + e.category).toLowerCase().includes(query.trim().toLowerCase()) &&
      (type === 'Бүгд' || (type === 'Орлого' ? e.amount > 0 : isSpending(e))),
  )
  return (
    <section className="panel">
      <div className="filters">
        <input
          type="search"
          value={query}
          onChange={(e) => search(e.target.value)}
          aria-label="Гүйлгээ хайх"
          placeholder="Гүйлгээ, ангилал хайх…"
        />
        <div className="switcher">
          {['Бүгд', 'Орлого', 'Зарлага'].map((key) => (
            <button aria-pressed={key === type} key={key} onClick={() => filter(key)}>
              {key}
            </button>
          ))}
        </div>
      </div>
      {entries.map((e) => (
        <EntryRow entry={e} key={e.id} />
      ))}
      {!entries.length && <p className="empty">Гүйлгээ олдсонгүй.</p>}
    </section>
  )
}

function Report() {
  const { data } = useDemo()
  const month = data.entries.filter((e) => e.day > -30)
  const income = total(month.filter((e) => e.amount > 0))
  const out = spending(month)
  const categories = Array.from(new Set(month.map((e) => e.category)))
    .map((name) => ({ name, amount: spending(month.filter((e) => e.category === name)) }))
    .filter((c) => c.amount > 0)
    .sort((a, b) => b.amount - a.amount)
  return (
    <div className="dashboard">
      <SpendingChart />
      <Budget />
      <section className="panel stack">
        <PanelTitle title="Зарлага ангиллаар · 30 хоног" />
        {categories.map((c) => (
          <div className="meter" key={c.name}>
            <div>
              {c.name}
              <b>{money(c.amount)}</b>
            </div>
            <progress value={c.amount} max={out} />
          </div>
        ))}
      </section>
      <section className="panel">
        <PanelTitle title="Сүүлийн 30 хоног" />
        <div className="line">
          Орлого<b className="positive">{money(income)}</b>
        </div>
        <div className="line">
          Зарлага<b>{money(out)}</b>
        </div>
        <div className="line">
          Зөрүү<b>{money(income - out)}</b>
        </div>
        <p className="insight">
          {categories.length
            ? 'Хамгийн их зарлагатай ангилал · ' + categories[0].name
            : 'Зарлага байхгүй байна.'}
        </p>
      </section>
    </div>
  )
}

function Savings() {
  const { data, open } = useDemo()
  const goals = data.goals.map((g) => ({ ...g, saved: g.saved + paid(data, g.id) }))
  return (
    <div className="stack">
      <div className="panel-head">
        <div>
          <small>Нийт хуримтлал</small>
          <h2 className="large">{money(goals.reduce((sum, g) => sum + g.saved, 0))}</h2>
        </div>
        <button className="secondary" onClick={() => open({ kind: 'goal' })}>
          <PlusIcon />
          Зорилго нэмэх
        </button>
      </div>
      <div className="two-col">
        {goals.map((goal) => {
          const Icon =
            goal.id === 'trip'
              ? AirplaneTiltIcon
              : goal.id === 'home'
                ? HouseIcon
                : goal.id === 'fund'
                  ? ShieldCheckIcon
                  : PiggyBankIcon
          return (
            <section className="panel stack" key={goal.id}>
              <h2>
                <Icon size={24} weight="duotone" />
                {goal.name}
              </h2>
              <div className="meter">
                <div>
                  <b>{money(goal.saved)}</b> {Math.round((goal.saved / goal.target) * 100)}%
                </div>
                <progress value={goal.saved} max={goal.target} />
                <small>Зорилго · {money(goal.target)}</small>
              </div>
              <button
                className="secondary"
                disabled={goal.saved >= goal.target}
                onClick={() => open({ kind: 'save', goal })}
              >
                {goal.saved >= goal.target ? 'Зорилгодоо хүрлээ' : 'Мөнгө нэмэх'}
              </button>
            </section>
          )
        })}
      </div>
    </div>
  )
}

export function Workspace({ page }: { page: Page }) {
  const { data, open, update } = useDemo()
  switch (page) {
    case 'ledger':
      return <Ledger />
    case 'report':
      return <Report />
    case 'savings':
      return <Savings />
    case 'tools':
      return <Tools />
    case 'fasting':
      return <Fasting />
    case 'movies':
    case 'notes': {
      const movie = page === 'movies'
      return (
        <section className="panel">
          <div className="panel-head">
            <h2>{movie ? 'Кино, цуврал' : 'Хийх зүйлс'}</h2>
            <button className="secondary" onClick={() => open({ kind: 'note', movie })}>
              <PlusIcon /> {movie ? 'Кино нэмэх' : 'Тэмдэглэл нэмэх'}
            </button>
          </div>
          <Notes movie={movie} />
        </section>
      )
    }
    case 'bills':
    case 'loans': {
      const loan = page === 'loans'
      const items = data[page].toSorted((a, b) => a.due - b.due)
      return (
        <section className="panel">
          <div className="panel-head">
            <div>
              <small>{loan ? 'Зээлийн үлдэгдэл' : 'Нийт төлөх дүн'}</small>
              <h2 className="large">{money(items.reduce((n, b) => n + remaining(data, b), 0))}</h2>
            </div>
            <button className="secondary" onClick={() => open({ kind: loan ? 'loan' : 'bill' })}>
              <PlusIcon />
              {loan ? 'Зээл нэмэх' : 'Төлбөр нэмэх'}
            </button>
          </div>
          <div className="row-list">
            {items.map((item) => (
              <BillRow item={item} loan={loan} key={item.id} />
            ))}
          </div>
        </section>
      )
    }
    case 'settings':
      return (
        <div className="two-col">
          <section className="panel stack">
            <PanelTitle title="Харагдац" />
            <button
              className="secondary"
              aria-pressed={data.dark}
              onClick={() => update({ dark: !data.dark })}
            >
              <MoonIcon size={19} />
              {data.dark ? 'Цайвар горим' : 'Бараан горим'}
            </button>
            <button className="secondary" onClick={() => open({ kind: 'budget' })}>
              Өдрийн хязгаар · {money(data.limit)}
            </button>
          </section>
          <section className="panel stack">
            <PanelTitle title="Демо горим" />
            <p>
              Энд зөвхөн зохиомол мэдээлэл ашиглана. Өөрчлөлт энэ табыг хаах хүртэл хадгалагдана. Бодит
              мэдээлэл бүү оруулаарай.
            </p>
            <button className="secondary" onClick={() => open({ kind: 'reset' })}>
              <ArrowCounterClockwiseIcon size={19} />
              Жишээ өгөгдлийг сэргээх
            </button>
          </section>
        </div>
      )
  }
}
