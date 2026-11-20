import { useState } from 'react'
import { ArrowUpRight, Bookmark, Check, Plus, Search } from 'lucide-react'
import { films, type Film, type FilmStates } from './model'
import { EmptyState, PageTitle } from './primitives'
import { featureArt as feature, filmPosters as artwork } from './film-art'
const states = ['queue', 'watched', 'all'] as const
const labels = { queue: 'To watch', watched: 'Watched', all: 'All titles', unsaved: 'Not saved' }

export function Cinema({ watchlist, onFilm }: { watchlist: FilmStates; onFilm: (film: Film) => void }) {
  const [view, setView] = useState<typeof states[number]>('queue')
  const [query, setQuery] = useState('')
  const spotlight = films[0]
  const visible = films.filter(film => (view === 'all' || view === watchlist[film.id]) && `${film.title} ${film.genre} ${film.format} ${film.origin}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <PageTitle number="04" label="The screening room" title="Cinema" description="A watchlist for films and series, in your own time." />
    <section className="cinema-feature" aria-label="Featured title">
      <img src={feature} alt="" width="1584" height="672" />
      <div className="cinema-feature-copy"><p className="eyebrow"><span>01</span><i /> In focus</p><h2>{spotlight.title}</h2><p>{spotlight.origin} · {spotlight.year} · {spotlight.length}</p><button className="quiet-button" type="button" onClick={() => onFilm(spotlight)}>View film <ArrowUpRight size={15} /></button></div>
    </section>
    <section className="film-collection" aria-labelledby="watchlist-heading"><div className="ledger-top"><h2 className="editorial-heading" id="watchlist-heading">Your watchlist</h2><label className="filter-search"><Search size={16} /><input type="search" aria-label="Search titles" placeholder="Search titles…" value={query} onChange={event => setQuery(event.target.value)} /></label></div>
      <div className="filter-row" aria-label="Filter watchlist">{states.map(state => <button key={state} type="button" aria-pressed={view === state} onClick={() => setView(state)}>{labels[state]} <span>{state === 'all' ? films.length : films.filter(film => watchlist[film.id] === state).length}</span></button>)}</div>
      {visible.length ? <ul className="poster-shelf">{visible.map(film => <li key={film.id}><button type="button" className="poster-button" onClick={() => onFilm(film)}><span className="poster-frame"><img src={artwork[film.id]} alt="" width="421" height="848" loading="lazy" />{watchlist[film.id] !== 'unsaved' && <span className="poster-state" aria-label={labels[watchlist[film.id]]}>{watchlist[film.id] === 'watched' ? <Check size={16} /> : <Bookmark size={15} />}</span>}</span><span className="poster-title"><b>{film.title}</b><ArrowUpRight size={17} /></span><span className="poster-caption">{film.format} · {film.year} · {film.genre}</span></button></li>)}</ul> : <EmptyState>{query ? 'No titles match that search.' : view === 'queue' ? 'Nothing queued. Open All titles to choose something.' : 'No titles marked watched yet.'}</EmptyState>}
    </section>
  </>
}

export function FilmDetails({ film, state, setState }: { film: Film; state: FilmStates[string]; setState: (value: FilmStates[string]) => void }) {
  return <>
    <div className="film-details"><img src={artwork[film.id]} alt="" width="96" height="140" /><div><p className="eyebrow">{labels[state]} · {film.genre}</p><p>{film.description}</p></div></div>
    <div className="modal-actions">{state !== 'unsaved' && <button className="quiet-button" type="button" onClick={() => setState('unsaved')}>Remove</button>}{state !== 'queue' && <button className="quiet-button" type="button" onClick={() => setState('queue')}><Plus size={16} /> Add to queue</button>}{state !== 'watched' && <button className="solid-button" type="button" onClick={() => setState('watched')}><Check size={16} /> Mark watched</button>}</div>
  </>
}
