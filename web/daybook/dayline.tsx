import { useState, type CSSProperties } from 'react'
import { Dot } from 'lucide-react'

type DaylineEvent = { minute: number; label: string; title: string }

function time(minute: number) {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

export function Dayline({ minute, events, timezone }: { minute: number | null; events: DaylineEvent[]; timezone: string }) {
  const [selected, setSelected] = useState<number | null>(null)
  const point = selected ?? minute ?? 0
  const event = events.find(event => event.minute === point)
  const pointTime = time(point)
  return <section className="dayline" aria-labelledby="dayline-heading">
    <div className="dayline-meta"><h2 id="dayline-heading"><span className="status-dot" /> Dayline</h2><span>{selected === null ? timezone : event?.title ?? `Exploring ${pointTime}`}</span></div>
    <div className="dayline-inside">
      <div className="dayline-track" style={{ '--day-now': `${(minute ?? 0) / 1440 * 100}%`, '--day-point': `${point / 1440 * 100}%` } as CSSProperties}>
        <div className="day-ticks" aria-hidden="true">{Array.from({ length: 97 }, (_, index) => <span key={index} data-major={index % 24 === 0} data-past={minute !== null && index * 15 <= minute} />)}</div>
        <input type="range" min={0} max={1440} value={point} disabled={minute === null} onChange={event => setSelected(Number(event.target.value))} aria-label="Explore time of day" aria-valuetext={minute === null ? 'Waiting for local time' : pointTime} />
        {minute !== null && <span className="dayline-cursor" aria-hidden="true"><span>{pointTime}</span></span>}
        {events.map(event => <button key={event.label} type="button" className="dayline-pin" style={{ left: `${event.minute / 1440 * 100}%` }} aria-label={`${event.title}, ${time(event.minute)}`} title={`${time(event.minute)} · ${event.title}`} onClick={() => setSelected(event.minute)} />)}
      </div>
      <div className="dayline-hours" aria-hidden="true"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
    </div>
    <button type="button" className="dayline-now" onClick={() => setSelected(null)} disabled={minute === null} aria-pressed={selected === null}><Dot size={16} aria-hidden="true" /> Now</button>
  </section>
}
