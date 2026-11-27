import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowDown, ArrowUp, Clapperboard, Search, RefreshCw } from "lucide-react";
import { DataBoundary } from "@/components/ui/data-loading";
import { movieStore } from "./lib/store";
import { fetchMovieCatalog } from "./lib/movies.functions";
import { applyMovieAction, episodeKey, posterUrl, titleKey, episodeLabels, watchLabels, watchStatuses, type Episode, type MovieAction, type Title, type WatchItem, type WatchStatus } from "./lib/types";

const button = "rounded-xl border px-3 py-2 text-sm transition hover:bg-accent disabled:opacity-40 disabled:cursor-not-allowed";
const input = "w-full rounded-xl border bg-transparent px-3 py-2 text-sm";
function Poster({ title }: { title: Title }) {
  const [failed, setFailed] = useState(false);
  return <div className="flex h-32 w-22 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-accent">{title.posterPath && !failed ? <img className="h-full w-full object-cover" loading="lazy" src={posterUrl(title.posterPath)} alt={`${title.title} хаалт`} onError={() => setFailed(true)} /> : <Clapperboard className="text-accent-foreground" aria-label="Плакат байхгүй" />}</div>;
}
export function MoviesPage() {
  const data = useSyncExternalStore(movieStore.subscribe, movieStore.get, movieStore.getServer);
  const storage = useSyncExternalStore(movieStore.subscribeStorage, movieStore.getStorage, movieStore.getServerStorage);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Title[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const searchTicket = useRef(0);
  const locked = busy || storage.status === "conflict" || storage.status === "loading";
  useEffect(() => { void movieStore.hydrate(); }, []);
  const item = data.items.find(i => titleKey(i) === selected);
  async function act(action: MovieAction) {
    if (locked) return;
    setError(""); setBusy(true);
    try {
      movieStore.set(previous => applyMovieAction(previous, action, new Date(Math.max(Date.now(), (Date.parse(previous.updatedAt) || 0) + 1)).toISOString()));
      await movieStore.push();
    } catch (err) { setError(err instanceof Error ? err.message : "Санах жагсаалтыг тохируулах боломжгүй."); }
    finally { setBusy(false); }
  }
  async function add(title: Title) {
    setBusy(true); setError("");
    try {
      const result = await fetchMovieCatalog({ data: { action: "details", id: title.id, mediaType: title.mediaType } });
      if (!result.ok) throw new Error(result.error);
      if (result.title) {
        movieStore.set(previous => applyMovieAction(previous, { action: "add", title: result.title! }));
        await movieStore.push(); setSelected(titleKey(result.title));
      }
    } catch (err) { setError(err instanceof Error ? err.message : "Нарийн бичгийг нэмж чадаагүй."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-6">
    <header className="life-page-header"><div><p className="v2-eyebrow">ҮЗЭХ ЖАГСААЛТ</p><h1 className="text-3xl font-semibold tracking-tight">Үзэх жагсаалт</h1><p className="mt-2 text-muted-foreground">Үзэх кино, цувралаа хадгалж, хаана зогссоноо тэмдэглээрэй.</p></div><button className={button} disabled={busy} onClick={() => void movieStore.refresh()}><RefreshCw className="mr-2 inline size-4" />Жагсаалтыг шинэчлэх</button></header>
    <form className="life-surface space-y-4 p-5" onSubmit={async e => {
      e.preventDefault(); const ticket = ++searchTicket.current; setSearching(true); setError(""); setResults(null);
      try { const result = await fetchMovieCatalog({ data: { action: "search", query } });
        if (ticket !== searchTicket.current) return;
        if (!result.ok) throw new Error(result.error); setResults(result.titles ?? []);
      } catch (err) { if (ticket === searchTicket.current) setError(err instanceof Error ? err.message : "Хайлтын ажил бүтээгүй."); }
      finally { if (ticket === searchTicket.current) setSearching(false); }
    }}>
      <label className="block font-medium" htmlFor="movie-search">Кино, цуврал хайх</label>
      <div className="flex gap-3"><input id="movie-search" className={input} placeholder="Хайлтын нэрс…" minLength={2} maxLength={200} required value={query} onChange={e => setQuery(e.target.value)} /><button className="v2-primary-button" disabled={searching}><Search className="mr-2 inline size-4" />{searching ? "Хайж байна…" : "Хайх"}</button></div>
      {results && <div className="space-y-3"><div className="flex justify-between"><p className="text-sm text-muted-foreground">{results.length ? "Хайлтын үр дүн" : "Нэр олдоогүй. Өөр нэрээр туршаарай."}</p><button type="button" className="text-sm underline" onClick={() => setResults(null)}>Ойролцоох үр дүн</button></div><div className="grid gap-3 md:grid-cols-2">{results.map(title => <article key={titleKey(title)} className="flex gap-4 rounded-xl border p-3"><Poster title={title} /><div className="min-w-0 flex-1"><h2 className="font-semibold">{title.title}</h2><p className="text-xs text-muted-foreground">{title.mediaType === "tv" ? "Цуврал" : "Кино"} · {title.year || "Жилдээ байхгүй"}</p><p className="my-2 line-clamp-2 text-sm text-muted-foreground">{title.overview || "Нийтлэл байхгүй."}</p><button type="button" className={button} disabled={locked || data.items.some(i => titleKey(i) === titleKey(title))} onClick={() => void add(title)}>{data.items.some(i => titleKey(i) === titleKey(title)) ? "Өмнө нь нэмсэн" : "+ Хэвлэлийн жагсаалтад нэмэх"}</button></div></article>)}</div></div>}
    </form>
    {error && <p role="alert" className="rounded-xl border border-red-500/30 p-3 text-red-500">{error}</p>}
    <p className="text-sm text-muted-foreground" role="status">{storage.status === "synced" ? "Санах жагсаалтыг синхронижуулсан" : storage.status === "syncing" ? "Синк хийж байна…" : storage.status === "conflict" ? "Таны төхөөрөмжүүд өөр өөр засвартай. Синхронжуулах диалогт ямар хуулбарыг хадгалахыг сонгоно уу." : storage.error ?? "Синхронизацийг хүлээж байх үед өөрчлөлтүүдийг энэ төхөөрөмж дээр хадгалдаг."}</p>
    <DataBoundary source={movieStore} label="Үзэх жагсаалтаа ачаалах…" layout="posters">
      {item ? <WatchDetails key={titleKey(item)} item={item} locked={locked} act={act} close={() => setSelected(null)} report={setError} /> : <>
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">Таны үзэх жагсаалт <span className="text-muted-foreground">{data.items.length}</span></h2><label className="flex items-center gap-2 text-sm">Үзүүлэг<select className={input} value={filter} onChange={e => setFilter(e.target.value)}><option value="all">Бүх нэрс</option>{watchStatuses.map(s => <option key={s} value={s}>{watchLabels[s]}</option>)}</select></label></div>
        {!data.items.length && <div className="life-surface p-10 text-center"><Clapperboard className="mx-auto mb-4 size-10 text-accent-foreground" /><h3 className="text-lg font-semibold">Дараагийн үзэх жагсаалтаа бүтээх</h3><p className="mt-2 text-muted-foreground">Кино эсвэл цуврал нэмэхийн тулд дээрээс хайж үзээрэй. Үзэх дарааллыг тохируулахын тулд нэрсийг дээш эсвэл доош шилжүүлнэ үү.</p></div>}
        <div className="grid gap-4 lg:grid-cols-2">{data.items.filter(i => filter === "all" || i.status === filter).map(i => {
          const index = data.items.indexOf(i), watched = Object.values(i.episodes).filter(s => s === "watched").length, skipped = Object.values(i.episodes).filter(s => s === "skipped").length;
          return <article key={titleKey(i)} className="life-surface flex gap-4 p-4"><Poster title={i} /><div className="min-w-0 flex-1"><p className="text-xs uppercase tracking-wide text-accent-foreground">#{index + 1} · {watchLabels[i.status]}</p><button className="mt-1 text-left text-lg font-semibold hover:underline" onClick={() => setSelected(titleKey(i))}>{i.title}</button><p className="text-sm text-muted-foreground">{i.year} · {i.mediaType === "tv" ? `${i.seasons.filter(s => s.number > 0).length} улирлууд` : "Кино"}</p>{i.mediaType === "tv" && <p className="mt-2 text-xs text-muted-foreground">{watched} ажиглагдсан · {skipped} орхисон · {i.episodeCount} ангиуд</p>}<div className="mt-3 flex flex-wrap gap-2"><button className={button} onClick={() => setSelected(titleKey(i))}>{i.status === "watching" ? "Цаашид үзээрэй" : "Нээх"}</button><button className={button} aria-label={`${i.title} · Дээш шилжүүлэх`} disabled={locked || index === 0} onClick={() => void act({ action: "move", key: titleKey(i), direction: -1 })}><ArrowUp className="size-4" /></button><button className={button} aria-label={`${i.title} · Доош шилжүүлэх`} disabled={locked || index === data.items.length - 1} onClick={() => void act({ action: "move", key: titleKey(i), direction: 1 })}><ArrowDown className="size-4" /></button></div></div></article>;
        })}</div>
      </>}
    </DataBoundary>
    <footer className="border-t pt-5 text-xs text-muted-foreground"><a className="font-bold text-sky-500 underline" href="https://www.themoviedb.org" target="_blank" rel="noreferrer"><img src="/tmdb-logo.svg" alt="TMDB" width="154" height="20" /></a><p className="mt-2">Энэ бүтээгдэхүүн нь TMDB API ашигладаг боловч TMDB-ийн дэмжлэг эсвэл гэрчилгээгүй.</p></footer>
  </div>;
}

function WatchDetails({ item, locked, act, close, report }: { item: WatchItem; locked: boolean; act: (a: MovieAction) => Promise<void>; close: () => void; report: (s: string) => void }) {
  const [notes, setNotes] = useState(item.notes);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [loading, setLoading] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [retry, setRetry] = useState(0);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);
  const key = titleKey(item);
  useEffect(() => {
    if (item.mediaType !== "tv") return;
    let cancelled = false;
    setLoading(true); setEpisodes([]); setCatalogError("");
    fetchMovieCatalog({ data: { action: "season", id: item.id, season: item.currentSeason } }).then(result => {
      if (cancelled) return;
      if (result.ok) setEpisodes(result.episodes ?? []); else setCatalogError(result.error);
    }).catch(() => { if (!cancelled) setCatalogError("Эпизодыг ачаалаж чадаагүй. Дахин туршаарай."); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [item.id, item.mediaType, item.currentSeason, retry]);
  const next = episodes.find(e => !item.episodes[episodeKey(e.season, e.number)] && (!e.airDate || e.airDate <= new Date().toISOString().slice(0, 10)));
  return <section className="life-surface space-y-5 p-5">
    <button className={button} onClick={close}>← Үзэх жагсаалтад буцах</button>
    <div className="flex gap-5"><Poster title={item} /><div><p className="text-sm text-accent-foreground">{item.mediaType === "tv" ? "ЦУВРАЛ" : "MOVIE"} · {item.year}</p><h2 className="mt-1 text-2xl font-semibold">{item.title}</h2><p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">{item.overview || "Нийтлэл байхгүй."}</p></div></div>
    <div className="flex flex-wrap items-end gap-4"><label className="space-y-1 text-sm">Төлөв<select className={input} value={item.status} disabled={locked} onChange={e => void act({ action: "update", key, status: e.target.value as WatchStatus })}>{watchStatuses.map(s => <option key={s} value={s}>{watchLabels[s]}</option>)}</select></label><button className={button} disabled={locked || refreshing} onClick={async () => {
      setRefreshing(true);
      try { const result = await fetchMovieCatalog({ data: { action: "details", id: item.id, mediaType: item.mediaType } });
        if (!result.ok) report(result.error); else if (result.title) { await act({ action: "metadata", title: result.title }); setRetry(v => v + 1); }
      } catch { report("Киноны мэдээллийг шинэчилж чадсангүй."); } finally { setRefreshing(false); }
    }}>{refreshing ? "Шинэчилж байна…" : "Киноны мэдээллийг шинэчлэх"}</button></div>
    <form className="space-y-2" onSubmit={e => { e.preventDefault(); void act({ action: "update", key, notes }); }}><label htmlFor="movie-notes" className="text-sm font-medium">Таны тэмдэглэл / хаана зогсоосон</label><textarea id="movie-notes" className={input} placeholder="24:30 цагт зогсоосон; энэ амралтын өдрүүдэд буцаж ир…" maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /><button className={button} disabled={locked || notes === item.notes}>тэмдэглэлийг хадгалах</button></form>
    {item.mediaType === "tv" && <div className="space-y-4 border-t pt-5"><div className="flex flex-wrap items-center justify-between gap-3"><label className="flex items-center gap-3 font-medium">Улирал<select className={input} value={item.currentSeason} disabled={locked} onChange={e => void act({ action: "update", key, currentSeason: Number(e.target.value) })}>{(item.seasons.length ? item.seasons : [{ number: item.currentSeason, name: `${item.currentSeason}-р улирал` }]).map(s => <option key={s.number} value={s.number}>{s.number === 0 ? "Тусгай зүйл" : s.name || `${s.number}-р улирал`}</option>)}</select></label>{!loading && next && <p className="text-sm text-accent-foreground">Энэ улирлын дараа: E{next.number} · {next.name}</p>}</div>
      <p className="text-xs text-muted-foreground">Хасагдсан ангиуд нь үзэгдэлээс тусдаа байдаг. "Тэндээс үзэв" нь энэ улирал дээр хамаарах бөгөөд хасагдсан ангиудыг хадгалдаг.</p>
      {loading && <p role="status">Ангиудыг ачаалж байна…</p>}{catalogError && <div role="alert"><p>{catalogError}</p><button className={button} onClick={() => setRetry(v => v + 1)}>Дахин турших ангиуд</button></div>}
      {!loading && !catalogError && !episodes.length && <p className="text-muted-foreground">Энэ улирлын хувьд аливаа ангины мэдээлэл хараахан байхгүй байна.</p>}
      {episodes.map(e => { const epKey = episodeKey(e.season, e.number), status = item.episodes[epKey] ?? "unwatched", reveal = status === "watched" || revealed[epKey];
        return <article key={e.id || epKey} className="space-y-3 rounded-xl border p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-medium">E{e.number} · {e.name}</h3><p className="text-xs text-muted-foreground">{e.airDate || "Гарсан огноо тодорхойгүй"} · {episodeLabels[status]}</p></div><select className="rounded-lg border bg-transparent px-3 py-2 text-sm" aria-label={`Эпизод ${e.number} байдал`} disabled={locked} value={status} onChange={event => void act({ action: "episode", key, season: e.season, episode: e.number, status: event.target.value as "watched" | "skipped" | "unwatched" })}><option value="unwatched">Үзээгүй</option><option value="watched">Үзсэн</option><option value="skipped">Алгассан</option></select></div>
          {reveal ? <div className="flex gap-3">{e.stillPath && <img className="hidden h-20 w-36 rounded-lg object-cover sm:block" loading="lazy" src={posterUrl(e.stillPath)} alt="Эпизод хэвээр байна" />}<p className="text-sm text-muted-foreground">{e.overview || "Нийтлэл байхгүй."}</p></div> : <button className="text-xs underline" onClick={() => setRevealed(v => ({ ...v, [epKey]: true }))}>Эпизодын товч танилцуулга (спойлер)</button>}
          <button className="text-xs text-accent-foreground underline disabled:opacity-40" disabled={locked} onClick={() => { if (window.confirm(`1-р ангиудыг тэмдэглэ${e.number} энэ улирлын үзэгдэл юу вэ? Одоогоор байгаа савлагааг салгасаар байх болно.`)) void act({ action: "episode", key, season: e.season, episode: e.number, status: "watched", through: true }); }}>Эндээс үзсэн</button>
        </article>;
      })}
    </div>}
    <button className="text-sm text-red-500 underline disabled:opacity-40" disabled={locked} onClick={() => { if (window.confirm(`Хасах ${item.title} болон түүний хадгалагдсан хөгжил дэвшил?`)) void act({ action: "remove", key }).then(close); }}>Жагсаалтаас хасах</button>
  </section>;
}
