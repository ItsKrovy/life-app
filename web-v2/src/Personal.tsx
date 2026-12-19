import { useEffect, useState } from 'react'
import {
  TimerIcon,
  ArrowRightIcon,
  CheckIcon,
  PencilSimpleIcon,
  CloudSunIcon,
  LightningIcon,
  ThermometerSimpleIcon,
  GameControllerIcon,
} from '@phosphor-icons/react'
import { useDemo } from './context'
import { timeSpan, weather } from './model'
import { PanelTitle } from './Rows'

export function Notes({ compact = false, movie = false }: { compact?: boolean; movie?: boolean }) {
  const { data, update, open } = useDemo()
  const key = movie ? 'movies' : 'notes'
  const notes = data[key]
  return (
    <div className="notes">
      {notes.slice(0, compact ? 4 : notes.length).map((note) => (
        <div className={'note' + (note.done ? ' done' : '')} key={note.id}>
          <button
            role="checkbox"
            aria-checked={note.done}
            aria-label={note.text}
            onClick={() =>
              update({ [key]: notes.map((n) => (n.id === note.id ? { ...note, done: !note.done } : n)) })
            }
          >
            {note.done && <CheckIcon size={14} weight="bold" />}
          </button>
          <button onClick={() => open({ kind: 'note', movie, note })}>
            {note.text}
            <PencilSimpleIcon size={16} />
          </button>
        </div>
      ))}
      {!notes.length && <p className="empty">Жагсаалт хоосон байна.</p>}
    </div>
  )
}

function useElapsed(fastStart: number | null) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!fastStart) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [fastStart])
  return fastStart ? Math.max(0, Math.floor((now - fastStart) / 1000)) : 0
}

export function FastingLink() {
  const { data } = useDemo()
  const elapsed = useElapsed(data.fastStart)
  return (
    <a className="panel fasting-link" href="#fasting">
      <span className="tile purple">
        <TimerIcon size={23} weight="duotone" />
      </span>
      <span>
        <b>Мацаг</b>
        <small>
          {data.fastStart ? timeSpan(elapsed) + ' · ' : 'Зорилго · '}
          {data.fastHours} цаг
        </small>
      </span>
      <ArrowRightIcon size={19} />
    </a>
  )
}

export function Fasting() {
  const { data, update } = useDemo()
  const { fastStart, fastHours, fastHistory } = data
  const elapsed = useElapsed(fastStart)
  return (
    <div className="two-col">
      <section className="panel stack">
        <PanelTitle title="Мацгийн хугацаа" />
        <strong className="large">{timeSpan(elapsed)}</strong>
        <progress value={elapsed} max={fastHours * 3600} />
        <label>
          Зорилго
          <select value={fastHours} onChange={(e) => update({ fastHours: Number(e.target.value) })}>
            {[12, 14, 16, 18, 20].map((hours) => (
              <option key={hours} value={hours}>
                {hours} цаг
              </option>
            ))}
          </select>
        </label>
        <button
          className="primary"
          onClick={() => {
            if (fastStart)
              update({ fastStart: null, fastHistory: [elapsed, ...fastHistory] }, 'Мацгийг бүртгэлээ')
            else update({ fastStart: Date.now() })
          }}
        >
          {fastStart ? 'Мацаг дуусгах' : 'Мацаг эхлүүлэх'}
        </button>
      </section>
      <section className="panel">
        <PanelTitle title="Мацгийн түүх" />
        {fastHistory.map((seconds, i) => (
          <div className="line" key={i}>
            Мацаг {fastHistory.length - i}
            <b>{timeSpan(seconds)}</b>
          </div>
        ))}
      </section>
    </div>
  )
}

export function Tools() {
  const { data, update } = useDemo()
  const { heater } = data
  return (
    <div className="two-col">
      <section className="panel stack">
        <h2>
          <CloudSunIcon /> Улаанбаатар
        </h2>
        <strong className="large">{weather(data.today)}°C</strong>
        <p>Багавтар үүлтэй · Салхи 3 м/с</p>
        <small>Цаг агаарын жишээ мэдээлэл</small>
      </section>
      <section className="panel stack">
        <h2>
          <ThermometerSimpleIcon /> Халаагуурын хуваарь
        </h2>
        <div className="two-fields">
          <label>
            Эхлэх
            <input
              type="time"
              value={heater.start}
              onChange={(e) => e.target.value && update({ heater: { ...heater, start: e.target.value } })}
            />
          </label>
          <label>
            Дуусах
            <input
              type="time"
              value={heater.end}
              onChange={(e) => e.target.value && update({ heater: { ...heater, end: e.target.value } })}
            />
          </label>
        </div>
        <button className="secondary" onClick={() => update({ heater: { ...heater, on: !heater.on } })}>
          {heater.on ? 'Хуваарь идэвхгүй болгох' : 'Хуваарь идэвхжүүлэх'}
        </button>
        <small>Энэ хуваарь төхөөрөмж удирдахгүй.</small>
      </section>
      <section className="panel stack">
        <h2>
          <LightningIcon /> Цахилгаан
        </h2>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            update({ reading: Number(new FormData(e.currentTarget).get('reading')) }, 'Заалтыг шинэчиллээ')
          }}
        >
          <label>
            Тоолуурын заалт (кВт·ц)
            <input
              name="reading"
              type="number"
              defaultValue={data.reading}
              required
              min={1130}
              max={9999999}
            />
          </label>
          <p>Сарын хэрэглээ · {data.reading - 1130} кВт·ц</p>
          <button className="secondary">Заалт шинэчлэх</button>
        </form>
      </section>
      <section className="panel stack">
        <h2>
          <GameControllerIcon /> Тоглоом
        </h2>
        <p>Хурдасгуурын нөөц</p>
        <strong className="large">{data.speedups} цаг</strong>
        <div className="two-fields">
          <button
            className="secondary"
            disabled={!data.speedups}
            onClick={() => update({ speedups: data.speedups - 1 })}
          >
            − 1 цаг
          </button>
          <button className="secondary" onClick={() => update({ speedups: data.speedups + 1 })}>
            + 1 цаг
          </button>
        </div>
      </section>
    </div>
  )
}
