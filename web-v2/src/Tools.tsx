import {
  CloudSunIcon,
  LightningIcon,
  ThermometerSimpleIcon,
  GameControllerIcon,
} from '@phosphor-icons/react'
import { useDemo } from './context'
import { weather } from './model'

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
