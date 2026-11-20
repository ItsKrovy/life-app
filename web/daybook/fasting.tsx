import { useState, type CSSProperties } from 'react'
import { Check, Clock3, Play } from 'lucide-react'
import { duration, fastEnd, initialClock, time, type Fast, type FastEntry } from './model'
import { EmptyState, PageTitle } from './primitives'

function Dial({ elapsed, fast }: { elapsed: number; fast: Fast }) {
  const seconds = Math.max(0, elapsed - fast.start)
  const remaining = Math.max(0, fast.goal * 3600 - seconds)
  const pct = Math.min(100, seconds / (fast.goal * 3600) * 100)
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(value => String(value).padStart(2, '0'))
  return <>
    <div className="fast-dial" role="img" aria-label={`${duration(seconds)} elapsed; ${duration(remaining)} to target`}>
      <svg viewBox="0 0 330 330" aria-hidden="true">
        <circle cx="165" cy="165" r="132" className="dial-track" />
        <circle cx="165" cy="165" r="132" pathLength="100" className="dial-progress" strokeDasharray={`${pct} 100`} transform="rotate(-90 165 165)" />
        {Array.from({ length: 48 }, (_, i) => <line className={i * 100 / 48 <= pct ? 'dial-tick dial-tick-active' : 'dial-tick'} key={i} x1="165" x2="165" y1={i % 6 === 0 ? 9 : 13} y2="20" transform={`rotate(${i * 7.5} 165 165)`} />)}
        <g transform={`rotate(${pct * 3.6} 165 165)`}><circle cx="165" cy="33" r="5" className="dial-tip" /></g>
      </svg>
      <div className="dial-face" aria-hidden="true"><p className="eyebrow">Elapsed time</p><p className="dial-time">{parts[0]}<span>:</span>{parts[1]}<span>:</span>{parts[2]}</p><p>{remaining === 0 ? 'Target reached' : `${duration(remaining)} to target`}</p></div>
    </div>
    <div className="fast-anchors"><div><small>Started</small><b>{time(initialClock + fast.start / 60)}</b></div><div><small>Goal</small><b>{fast.goal} hours</b></div><div><small>Target</small><b>{time(fastEnd(fast))}</b></div></div>
  </>
}

export function Fasting({ elapsed, fast, sessions, start, end }: { elapsed: number; fast: Fast | null; sessions: FastEntry[]; start: (goal: number) => void; end: () => void }) {
  const [goal, setGoal] = useState(16)
  return <>
    <PageTitle number="03" label="Timekeeper" title="Fasting" description="Your current window and the sessions behind it." />
    <div className="fasting-workspace">
      <section className="fast-instrument" aria-labelledby="fast-heading">
        <div className="fast-instrument-heading"><h2 id="fast-heading"><span className="status-dot" /> {fast ? 'Fasting in progress' : 'No active fast'}</h2><span>UTC+8</span></div>
        {fast ? <><Dial fast={fast} elapsed={elapsed} /><button className="quiet-button end-fast" type="button" onClick={end}>End fast</button></> : <form className="start-fast" onSubmit={event => { event.preventDefault(); start(goal) }}>
          <div className="idle-clock"><Clock3 size={38} strokeWidth={1.2} /></div><h3>Start a window</h3><p>Choose a target duration for this session.</p>
          <fieldset><legend className="sr-only">Duration goal</legend>{[12, 14, 16, 18].map(hours => <label key={hours}><input type="radio" name="goal" value={hours} checked={goal === hours} onChange={() => setGoal(hours)} /><span>{hours}h</span></label>)}</fieldset>
          <button className="solid-button" type="submit"><Play size={15} /> Start fast</button>
        </form>}
      </section>
      <section className="fast-history" aria-labelledby="session-history">
        <div className="section-top"><h2 id="session-history">Session history</h2><span className="section-count">{String(sessions.length).padStart(2, '0')}</span></div>
        {sessions.length ? <ol>{sessions.map(session => {
          const reached = session.seconds >= session.goal * 3600
          return <li key={session.id}><span className="history-icon" data-goal={reached}>{reached ? <Check size={15} /> : <Clock3 size={15} />}</span><span className="attention-title"><b>{session.date}</b><small>{reached ? 'Target reached' : 'Ended before target'} · {session.goal}h goal</small></span><strong>{duration(session.seconds)}</strong><span className="history-progress" aria-hidden="true" style={{ '--session-fill': `${Math.min(100, session.seconds / (session.goal * 3600) * 100)}%` } as CSSProperties} /></li>
        })}</ol> : <EmptyState>Your completed sessions will appear here.</EmptyState>}
      </section>
    </div>
  </>
}
