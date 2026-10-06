import { useState, useSyncExternalStore } from "react";
import { DataBoundary } from "@/components/ui/data-loading";
import { koreanStore } from "./lib/store";
import { validateGrade, weekStart, type Grade } from "./lib/types";
function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
export function KoreanPage() {
  const data = useSyncExternalStore(koreanStore.subscribe, koreanStore.get, koreanStore.getServer);
  const storage = useSyncExternalStore(koreanStore.subscribeStorage, koreanStore.getStorage, koreanStore.getServerStorage);
  const [date, setDate] = useState(() => today());
  const [score, setScore] = useState(""); const [total, setTotal] = useState("100"); const [notes, setNotes] = useState("");
  const [message, setMessage] = useState(""); const [error, setError] = useState("");
  const locked = storage.status === "conflict";
  const selected = (() => { try { return data.grades.find(g => g.week === weekStart(date)); } catch { return undefined; } })();
  function edit(g: Grade) { setDate(g.week); setScore(String(g.score)); setTotal(String(g.total)); setNotes(g.notes); setMessage(""); setError(""); }
  return <div className="space-y-6">
    <header className="life-page-header"><div><p className="v2-eyebrow">KOREAN</p><h1>Weekly grade recorder</h1><p className="mt-2 text-muted-foreground">Enter your Korean score each week. Weeks run Monday to Sunday.</p></div></header>
    <DataBoundary source={koreanStore} label="Loading Korean grades…">
      <form className="life-surface space-y-4 p-6 max-w-2xl" onSubmit={e => { e.preventDefault(); try {
        if (!score.trim() || !total.trim()) throw new Error("Enter your score and maximum score.");
        const grade = validateGrade({week:date, score:Number(score), total:Number(total), notes});
        koreanStore.set(prev => ({updatedAt:new Date().toISOString(), grades:[...prev.grades.filter(g => g.week !== grade.week), grade].sort((a,b) => b.week.localeCompare(a.week))}));
        setError(""); setMessage(`Recorded score for the week of ${grade.week}.`);
      } catch (err) { setError(err instanceof Error ? err.message : "Unable to record score."); } }}>
        <h2 className="text-xl font-semibold">{selected ? "Update weekly score" : "Record a score"}</h2>
        <label className="block">Date in the week<input className="heater-input" type="date" required value={date} onChange={e => {setDate(e.target.value); setMessage("");}} /></label>
        <div className="grid grid-cols-2 gap-4"><label>Score<input className="heater-input" type="number" min="0" step="any" required value={score} onChange={e => setScore(e.target.value)} /></label><label>Maximum score<input className="heater-input" type="number" min="0.01" step="any" required value={total} onChange={e => setTotal(e.target.value)} /></label></div>
        <label className="block">Notes (optional)<textarea className="heater-input" maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /></label>
        {selected && <p className="text-sm text-muted-foreground">This week already has {selected.score} / {selected.total}. Saving replaces that score. <button type="button" className="underline" onClick={() => edit(selected)}>Load saved score</button></p>}
        <button className="v2-primary-button" disabled={locked} type="submit">{selected ? "Update score" : "Save score"}</button>
        {error && <p role="alert" className="text-red-500">{error}</p>}{message && <p role="status">{message}</p>}
        <p className="text-sm text-muted-foreground" role="status">{storage.status === "synced" ? "Grades synced" : storage.status === "syncing" ? "Syncing grades…" : storage.error ?? "Saved on this device · sync on refresh or the next quarter-hour."}</p>
      </form>
      <section className="life-surface p-6 space-y-4"><h2 className="text-xl font-semibold">Grade history</h2>
        {data.grades.length === 0 ? <p className="text-muted-foreground">No grades yet. Add your first weekly score above.</p> : <>
          <p className="text-sm text-muted-foreground">{data.grades.length} weeks recorded · Average {Math.round(data.grades.reduce((sum,g) => sum + g.score / g.total * 100,0) / data.grades.length)}%</p>
          <div className="space-y-4">{data.grades.map(g => <article key={g.week} className="rounded-xl border p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-medium">Week of {g.week}</h3><p className="text-xl font-semibold">{g.score} / {g.total} <span className="text-sm text-muted-foreground">({Math.round(g.score/g.total*100)}%)</span></p></div><div className="flex gap-4"><button type="button" onClick={() => edit(g)}>Edit</button><button type="button" disabled={locked} onClick={() => { if (window.confirm(`Delete the score for the week of ${g.week}?`)) koreanStore.set(prev => ({updatedAt:new Date().toISOString(), grades:prev.grades.filter(item => item.week !== g.week)})); }}>Delete</button></div></div>{g.notes && <p className="mt-3 whitespace-pre-wrap text-sm text-muted-foreground">{g.notes}</p>}</article>)}</div>
        </>}
      </section>
    </DataBoundary>
  </div>;
}
