import { useState, type CSSProperties } from 'react'
import { ArrowRight, ArrowUpRight, Clock3, CloudSun, Dot, NotebookPen, Plus, ReceiptText, Smartphone, Wallet, Zap } from 'lucide-react'
import { allowance, balance, bills, clockMinute, duration, fastEnd, films, mnt, time, todaySpent, type Fast, type FilmStates, type Transaction } from './model'
import { ProgressStrip, TextLink } from './primitives'
import { filmPosters } from './film-art'

function Dayline({ minute, events }: { minute: number; events: { minute: number; label: string; title: string }[] }) {
  const [selected, setSelected] = useState<number | null>(null)
  const point = selected ?? minute
  const event = events.find(event => event.minute === point)
  const pointTime = point === 1440 ? '24:00' : time(point)
  return <section className="dayline" aria-labelledby="dayline-heading">
    <div className="dayline-meta"><h2 id="dayline-heading"><span className="status-dot" /> Dayline</h2><span>{selected === null ? 'Ulaanbaatar · UTC+8' : event?.title ?? `Exploring ${pointTime}`}</span></div>
    <div className="dayline-inside">
      <div className="dayline-track" style={{ '--day-now': `${minute / 1440 * 100}%`, '--day-point': `${point / 1440 * 100}%` } as CSSProperties}>
        <div className="day-ticks" aria-hidden="true">{Array.from({ length: 97 }, (_, index) => <span key={index} data-major={index % 24 === 0} data-past={index * 15 <= minute} />)}</div>
        <input type="range" min={0} max={1440} value={point} onChange={event => { setSelected(Number(event.target.value)) }} aria-label="Explore time of day" aria-valuetext={pointTime} />
        <span className="dayline-cursor" aria-hidden="true"><span>{pointTime}</span></span>
        {events.map(event => <button key={event.label} type="button" className="dayline-pin" style={{ left: `${event.minute / 1440 * 100}%` }} aria-label={`${event.title}, ${time(event.minute)}`} title={`${time(event.minute)} · ${event.title}`} onClick={() => setSelected(event.minute)} />)}
      </div>
      <div className="dayline-hours" aria-hidden="true"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
    </div>
    <button type="button" className="dayline-now" onClick={() => setSelected(null)} aria-pressed={selected === null}><Dot size={16} /> Now</button>
  </section>
}

export function Today({ transactions, paid, elapsed, fast, watchlist, onExpense, onNote }: { transactions: Transaction[]; paid: string[]; elapsed: number; fast: Fast | null; watchlist: FilmStates; onExpense: () => void; onNote: () => void }) {
  const minute = Math.min(clockMinute(elapsed), 1439)
  const spent = todaySpent(transactions)
  const nextBills = bills.filter(bill => !paid.includes(bill.id) && bill.day < 23)
  const events = [{ minute: 1110, label: 'study', title: 'Korean practice' }]
  for (const bill of nextBills.filter(bill => bill.day === 21)) events.push({ minute: bill.time, label: bill.id, title: bill.name })
  if (fast && fastEnd(fast) >= 0 && fastEnd(fast) < 1440) events.push({ minute: fastEnd(fast), label: 'fast', title: 'Fasting target' })
  const pick = films.find(film => watchlist[film.id] === 'queue')
  const remaining = allowance - spent
  return <>
    <header className="today-title">
      <div><p className="eyebrow"><span>01</span><i /> The Daybook</p><h1>Today<em>.</em></h1><p>Wednesday, 21 October 2026</p></div>
      <div className="weather-stamp"><div><CloudSun size={30} strokeWidth={1.35} aria-hidden="true" /><strong>−3°</strong></div><p>Ulaanbaatar<span>Partly cloudy</span></p></div>
    </header>
    <Dayline minute={minute} events={events} />
    <div className="brief-grid">
      <section className="brief-money" aria-labelledby="spending-room">
        <div className="section-top"><h2 id="spending-room">Spending room</h2><TextLink to="money">Open Money</TextLink></div>
        <div className="spending-instrument">
          <div className="instrument-top"><span><Wallet size={16} strokeWidth={1.5} /> {remaining >= 0 ? 'Safe to spend today' : 'Over today’s allowance'}</span><span className="instrument-date">21 OCT</span></div>
          <p className="spending-amount">{mnt(Math.abs(remaining))}</p>
          <p className="instrument-caption">{mnt(spent)} spent of {mnt(allowance)} today</p>
          <ProgressStrip value={64} />
          <div className="instrument-bottom"><span><b>{mnt(balance(transactions))}</b> left this cycle</span><span>9 days to reset</span></div>
        </div>
      </section>
      <section className="brief-attention" aria-labelledby="attention">
        <div className="section-top"><h2 id="attention">Needs attention</h2><span className="section-count">{String(nextBills.length).padStart(2, '0')}</span></div>
        <div className="attention-list">{nextBills.length ? nextBills.map(bill => {
          const Icon = bill.id === 'heat' ? Zap : bill.id === 'mobile' ? Smartphone : ReceiptText
          return <a className="attention-row" key={bill.id} href="#bills">
            <span className="attention-icon" data-urgent={bill.day <= 21}><Icon size={17} strokeWidth={1.65} /></span>
            <span className="attention-title"><b>{bill.name}</b><small>{bill.day < 21 ? 'Overdue' : bill.day === 21 ? 'Due today' : 'Due tomorrow'}</small></span>
            <span className="attention-amount">{mnt(bill.amount)}</span><ArrowUpRight size={15} className="attention-arrow" aria-hidden="true" />
          </a>
        }) : <p className="empty-state">No overdue bills or payments due by tomorrow.</p>}</div>
        <div className="attention-footer"><ReceiptText size={15} aria-hidden="true" /><TextLink to="bills">View all bills</TextLink></div>
      </section>
      <section className="brief-tracking" aria-labelledby="tracking">
        <div className="section-top"><h2 id="tracking">In progress</h2><span className="eyebrow">Tracking</span></div>
        <a className="tracking-row" href="#fasting"><span className="tracking-icon"><Clock3 size={21} strokeWidth={1.55} /></span><span className="attention-title"><b>{fast ? 'Fasting window' : 'No active fast'}</b><small>{fast ? `${fast.goal}h goal · ${time(fastEnd(fast))} target` : 'Start when you’re ready'}</small></span><span className="tracking-time">{fast && duration(elapsed - fast.start)}</span><ArrowRight size={16} className="attention-arrow" aria-hidden="true" /></a>
        {pick && <a className="tracking-row" href="#cinema"><img className="tracking-thumb" src={filmPosters[pick.id]} alt="" loading="lazy" /><span className="attention-title"><b>{pick.title}</b><small>Next in your watchlist</small></span><span className="tracking-time">{pick.length}</span><ArrowRight size={16} className="attention-arrow" aria-hidden="true" /></a>}
      </section>
      <section className="brief-capture" aria-labelledby="quick-capture">
        <div className="section-top"><h2 id="quick-capture">Quick capture</h2></div>
        <button className="capture-row" type="button" onClick={onExpense}><Plus size={17} /><span>Log an expense</span><ArrowUpRight size={15} /></button>
        <button className="capture-row" type="button" onClick={onNote}><NotebookPen size={17} /><span>Write a note</span><ArrowUpRight size={15} /></button>
      </section>
    </div>
  </>
}
