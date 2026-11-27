import { useState, useSyncExternalStore } from "react";
import { DataBoundary } from "@/components/ui/data-loading";
import { koreanStore } from "./lib/store";
import { validateGrade, weekStart, type Grade } from "./lib/types";
function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }
export function KoreanGrades() {
  const data = useSyncExternalStore(koreanStore.subscribe, koreanStore.get, koreanStore.getServer);
  const storage = useSyncExternalStore(koreanStore.subscribeStorage, koreanStore.getStorage, koreanStore.getServerStorage);
  const [date, setDate] = useState(() => today());
  const [score, setScore] = useState(""); const [total, setTotal] = useState("100"); const [notes, setNotes] = useState("");
  const [message, setMessage] = useState(""); const [error, setError] = useState("");
  const locked = storage.status === "conflict";
  const selected = (() => { try { return data.grades.find(g => g.week === weekStart(date)); } catch { return undefined; } })();
  function edit(g: Grade) { setDate(g.week); setScore(String(g.score)); setTotal(String(g.total)); setNotes(g.notes); setMessage(""); setError(""); }
  return <div className="space-y-6">
    <header className="life-page-header"><div><p className="v2-eyebrow">KOREAN</p><h1>Долоо хоног бүрийн үнэлгээний бичлэг</h1><p className="mt-2 text-muted-foreground">Солонгос хэлний оноогоо долоо хоног бүр оруулна уу. Долоо хоног Даваагаас Ням хүртэл үргэлжилнэ.</p></div></header>
    <DataBoundary source={koreanStore} label="Солонгосын үнэлгээг татаж байна…">
      <form className="life-surface space-y-4 p-6 max-w-2xl" onSubmit={e => { e.preventDefault(); try {
        if (!score.trim() || !total.trim()) throw new Error("Таны оноо болон хамгийн их оноог оруул.");
        const grade = validateGrade({week:date, score:Number(score), total:Number(total), notes});
        koreanStore.set(prev => ({...prev, updatedAt:new Date().toISOString(), grades:[...prev.grades.filter(g => g.week !== grade.week), grade].sort((a,b) => b.week.localeCompare(a.week))}));
        setError(""); setMessage(`Долоо хоногийн бүртгэгдсэн оноо ${grade.week}.`);
      } catch (err) { setError(err instanceof Error ? err.message : "Тооллыг бүртгэж чадахгүй байна."); } }}>
        <h2 className="text-xl font-semibold">{selected ? "Долоо хоногийн оноог шинэчлэх" : "Оноо бүртгэх"}</h2>
        <label className="block">Долооны өдөр<input className="heater-input" type="date" required value={date} onChange={e => {setDate(e.target.value); setMessage("");}} /></label>
        <div className="grid grid-cols-2 gap-4"><label>Оноо<input className="heater-input" type="number" min="0" step="any" required value={score} onChange={e => setScore(e.target.value)} /></label><label>Дээд оноо<input className="heater-input" type="number" min="0.01" step="any" required value={total} onChange={e => setTotal(e.target.value)} /></label></div>
        <label className="block">Тэмдэглэл (заавал бөглөхгүй)<textarea className="heater-input" maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /></label>
        {selected && <p className="text-sm text-muted-foreground">Энэ долоо хоног аль хэдийн болсон {selected.score} / {selected.total}. Сахих нь энэ оноог сольдог. <button type="button" className="underline" onClick={() => edit(selected)}>Хадгалсан оноог ачаалах</button></p>}
        <button className="v2-primary-button" disabled={locked} type="submit">{selected ? "Оноог шинэчлэх" : "Оноо хадгалах"}</button>
        {error && <p role="alert" className="text-red-500">{error}</p>}{message && <p role="status">{message}</p>}
        <p className="text-sm text-muted-foreground" role="status">{storage.status === "synced" ? "Дүнг синк хийлээ" : storage.status === "syncing" ? "Дүнг синк хийж байна…" : storage.error ?? "Энэ төхөөрөмж дээр хадгалагдсан · синхронизац нь хүлээгдэж байна."}</p>
      </form>
      <section className="life-surface p-6 space-y-4"><h2 className="text-xl font-semibold">Дүнгийн түүх</h2>
        {data.grades.length === 0 ? <p className="text-muted-foreground">Одоогоор дүн бүртгээгүй байна. Эхний долоо хоногийн оноогоо нэмнэ үү.</p> : <>
          <p className="text-sm text-muted-foreground">{data.grades.length} тэмдэглэгдсэн долоо хоног · Дундаж {Math.round(data.grades.reduce((sum,g) => sum + g.score / g.total * 100,0) / data.grades.length)}%</p>
          <div className="space-y-4">{data.grades.map(g => <article key={g.week} className="rounded-xl border p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-medium">Долоо хоног {g.week}</h3><p className="text-xl font-semibold">{g.score} / {g.total} <span className="text-sm text-muted-foreground">({Math.round(g.score/g.total*100)}%)</span></p></div><div className="flex gap-4"><button type="button" onClick={() => edit(g)}>Засах</button><button type="button" disabled={locked} onClick={() => { if (window.confirm(`Долоо хоногийн оноог устгах ${g.week}?`)) koreanStore.set(prev => ({...prev, updatedAt:new Date().toISOString(), grades:prev.grades.filter(item => item.week !== g.week)})); }}>Устгах</button></div></div>{g.notes && <p className="mt-3 whitespace-pre-wrap text-sm text-muted-foreground">{g.notes}</p>}</article>)}</div>
        </>}
      </section>
    </DataBoundary>
  </div>;
}
