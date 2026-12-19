import { lazy, Suspense, useState } from 'react'
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  ArrowRightIcon,
  CaretDownIcon,
  EyeIcon,
  EyeSlashIcon,
  PencilSimpleIcon,
  TrendDownIcon,
  TrendUpIcon,
  CalendarBlankIcon,
  CheckIcon,
  PlusIcon,
} from '@phosphor-icons/react'
import { useDemo } from './context'
import { balance, dateAt, money, spending, total, upcoming } from './model'
import { BillRow, EntryRow, PanelTitle } from './Rows'
import { Notes, FastingLink } from './Personal'

const Trend = lazy(() => import('./Trend'))

function Balance() {
  const { data, update } = useDemo()
  const monthly = data.entries.filter((row) => row.day > -30)
  const income = total(monthly.filter((row) => row.amount > 0))
  return (
    <section className="balance">
      <div className="balance-label">
        Дансны үлдэгдэл
        <button
          className="icon"
          aria-label={data.hidden ? 'Үлдэгдэл харуулах' : 'Үлдэгдэл нуух'}
          onClick={() => update({ hidden: !data.hidden })}
        >
          {data.hidden ? <EyeSlashIcon size={20} /> : <EyeIcon size={20} />}
        </button>
      </div>
      <strong data-testid="balance">{data.hidden ? '••••••' : money(balance(data))}</strong>
      <div className="flows" role="group" aria-label="Сүүлийн 30 хоног" title="Сүүлийн 30 хоног">
        <a href="#report">
          <i>
            <ArrowDownLeftIcon size={18} weight="bold" />
          </i>
          <span>
            Орлого<b>{data.hidden ? '••••' : money(income)}</b>
          </span>
        </a>
        <a href="#ledger">
          <i>
            <ArrowUpRightIcon size={18} weight="bold" />
          </i>
          <span>
            Зарлага<b>{data.hidden ? '••••' : money(spending(monthly))}</b>
          </span>
        </a>
      </div>
    </section>
  )
}

export function Budget() {
  const { data, open } = useDemo()
  const spent = spending(data.entries.filter((row) => row.day === 0))
  const left = data.limit - spent
  const percent = Math.round((100 * spent) / data.limit)
  const over = left < 0
  return (
    <section className={'panel budget' + (over ? ' over' : '')}>
      <div className="panel-head">
        <h2>Өдрийн төсөв</h2>
        <button className="icon edit" aria-label="Төсөв засах" onClick={() => open({ kind: 'budget' })}>
          <PencilSimpleIcon size={18} />
        </button>
      </div>
      <div className="budget-body">
        <div className="donut">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle cx="60" cy="60" r="52" pathLength="100" stroke="var(--track)" />
            <circle
              cx="60"
              cy="60"
              r="52"
              pathLength="100"
              stroke="currentColor"
              strokeLinecap="round"
              strokeDasharray={Math.min(100, percent) + ' 100'}
              opacity={spent ? 1 : 0}
            />
          </svg>
          <div>
            <strong>{percent > 999 ? '999+' : percent}%</strong>
            <small>ашигласан</small>
          </div>
        </div>
        <div className="legend">
          <div>
            <span>Зарцуулсан</span>
            <b>{money(spent)}</b>
          </div>
          <div>
            <span>{over ? 'Хэтэрсэн' : 'Үлдсэн'}</span>
            <b>{money(Math.abs(left))}</b>
          </div>
        </div>
      </div>
      <div className="budget-base">
        <span>Өдрийн хязгаар</span>
        <b>{money(data.limit)}</b>
      </div>
    </section>
  )
}

export function SpendingChart() {
  const { data } = useDemo()
  const [period, setPeriod] = useState(7)
  const series = Array.from({ length: period }, (_, i) => {
    const offset = i - period + 1
    const day = dateAt(data.today, offset)
    return {
      label: day.getUTCMonth() + 1 + '/' + String(day.getUTCDate()).padStart(2, '0'),
      amount: spending(data.entries.filter((row) => row.day === offset)),
    }
  })
  const sum = series.reduce((n, day) => n + day.amount, 0)
  const previous = spending(data.entries.filter((row) => row.day <= -period && row.day > -period * 2))
  const change = previous ? ((sum - previous) / previous) * 100 : 0
  return (
    <section className="panel trend">
      <div className="panel-head">
        <h2>Зарлагын тойм</h2>
        <label className="range">
          <CalendarBlankIcon size={16} />
          <span>{period} хоног</span>
          <CaretDownIcon size={14} />
          <select
            aria-label="Графикийн хугацаа"
            value={period}
            onChange={(e) => setPeriod(Number(e.target.value))}
          >
            {[7, 14, 30].map((n) => (
              <option key={n} value={n}>
                {n} хоног
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="chart-total">
        <strong>{money(sum)}</strong>
        {previous > 0 && (
          <span className={change > 0 ? 'rise' : 'fall'} title={'Өмнөх ' + period + ' хоногтой харьцуулахад'}>
            {change > 0 ? <TrendUpIcon size={15} weight="bold" /> : <TrendDownIcon size={15} weight="bold" />}
            {Math.abs(change).toFixed(1)}%
          </span>
        )}
        {previous > 0 && <small>өмнөх {period} хоногоос</small>}
      </div>
      <Suspense fallback={<div className="chart" />}>
        <Trend series={series} />
      </Suspense>
    </section>
  )
}

function Bills() {
  const { data } = useDemo()
  const bills = upcoming(data).slice(0, 4)
  return (
    <section className="panel soon">
      <PanelTitle title="Удахгүй төлөх" page="bills" />
      <div className="row-list">
        {bills.map((item) => (
          <BillRow item={item} key={item.id} />
        ))}
      </div>
      {!bills.length && (
        <p className="empty">
          <CheckIcon />
          Бүх төлбөр төлөгдсөн.
        </p>
      )}
    </section>
  )
}

export function Overview() {
  const { data, open } = useDemo()
  return (
    <div className="dashboard">
      <Balance />
      <Budget />
      <SpendingChart />
      <Bills />
      <section className="panel recent">
        <PanelTitle title="Сүүлийн гүйлгээ" page="ledger" />
        <div className="row-list">
          {data.entries.slice(0, 5).map((entry) => (
            <EntryRow entry={entry} key={entry.id} />
          ))}
        </div>
      </section>
      <div className="personal-overview">
        <section className="panel tasks">
          <div className="panel-head">
            <h2>Хийх зүйлс</h2>
            <button
              className="icon edit"
              aria-label="Тэмдэглэл нэмэх"
              onClick={() => open({ kind: 'note', movie: false })}
            >
              <PlusIcon size={19} />
            </button>
          </div>
          <Notes compact />
          <a href="#notes" className="more">
            Бүх тэмдэглэл <ArrowRightIcon />
          </a>
        </section>
        <FastingLink />
      </div>
    </div>
  )
}
