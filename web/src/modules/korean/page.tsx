import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { BookOpen, CalendarDays, Check, Languages, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import type { ModulePageProps } from "../types";
import { koreanOperation } from "./lib/functions";
import { MODEL_CHOICES, type Activity, type Dashboard, type Kind, type Operation, type Settings } from "./lib/types";
import { clearKoreanDrafts, pruneDrafts, readDraft, removeDraft, writeDraft, type LocalDraft } from "./lib/drafts";
import { calendar } from "./lib/calendar";
import { requestSync } from "@/lib/sync-registry";

const sections=["daily","weekly","playground","history","settings"];
function download(text:string,name:string,type:string) {const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
const label=(s:string)=>s.replaceAll("_"," ").replace(/^./,c=>c.toUpperCase());
export function KoreanPage({segments}:ModulePageProps) {
  const section=sections.includes(segments[0])?segments[0]:"daily";
  const [dashboard,setDashboard]=useState<Dashboard|null>(null);const [activity,setActivity]=useState<Activity|null>(null);
  const [history,setHistory]=useState<Activity[]>([]);const [answers,setAnswers]=useState<Record<string,string>>({});
  const [conflict,setConflict]=useState<LocalDraft|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState("");
  const [saved,setSaved]=useState("");const [confirm,setConfirm]=useState<"seal"|"delete"|null>(null);const [hints,setHints]=useState<Set<string>>(new Set());
  const activityRef=useRef(activity);activityRef.current=activity;const dashboardRef=useRef(dashboard);dashboardRef.current=dashboard;
  const flight=useRef(false);const epoch=useRef(0);const selection=useRef(section);selection.current=section;
  const applyActivity=useCallback((a:Activity,d:Dashboard|null=dashboardRef.current)=> {
    const current=activityRef.current;
    if(current?.id===a.id && (a.revision<current.revision || current.status==="completed"&&a.status!=="completed" || current.questions.length>0&&a.questions.length===0))return;
    activityRef.current=a;
    setActivity(a);const local=d?readDraft(d,a):null;
    if(a.readOnly) {setAnswers(a.draft.answers);setConflict(null);if(d)removeDraft(d,a);}
    else if(local && JSON.stringify(local.answers)!==JSON.stringify(a.draft.answers)) {
      setAnswers(local.answers);setConflict(local.revision===a.revision?null:local);setSaved(local.revision===a.revision?"Draft saved on this device; save to sync.":"Draft conflict: choose a copy before continuing.");
    } else {setAnswers(a.draft.answers);setConflict(null);setSaved("Draft saved on server.");}
  },[]);
  const call=useCallback(async(op:Operation)=> {
    const result=await koreanOperation({data:op});if(!result.ok) {if(result.status===401)clearKoreanDrafts();throw new Error(result.error);}
    return result;
  },[]);
  const refresh=useCallback(async()=> {
    const ticket=epoch.current;setError("");
    try {
      const r=await call({action:"dashboard"});if(ticket!==epoch.current || !r.dashboard)return;
      const d=r.dashboard;pruneDrafts(d);setDashboard(d);
      const active=selection.current==="daily"?d.daily:selection.current==="weekly"?d.weekly:null;
      if(active && active.status!=="locked") {
        applyActivity(active,d);
        if(!flight.current && (active.kind==="daily" || active.job && ["queued","running","dispatching"].includes(active.job.status))) {
          const ar=await call({action:"activity",activityId:active.id});if(ticket===epoch.current && ar.activity)applyActivity(ar.activity,d);
        }
      }
      if(selection.current==="history") {const h=await call({action:"history"});if(ticket===epoch.current)setHistory(h.history??[]);}
    }catch(e){if(ticket===epoch.current)setError(e instanceof Error?e.message:"Unable to refresh. Your saved work is preserved.");}
  },[call,applyActivity]);
  useEffect(()=> {epoch.current++;setActivity(null);setConflict(null);setSaved("");setHints(new Set());void refresh();const resume=()=>{if(!document.hidden)void refresh();};document.addEventListener("visibilitychange",resume);window.addEventListener("online",resume);return()=>{epoch.current++;document.removeEventListener("visibilitychange",resume);window.removeEventListener("online",resume);};},[section,refresh]);
  const pending=activity?.job && ["queued","running","dispatching"].includes(activity.job.status);
  useEffect(()=> {
    if(!pending || !activity)return;let cancelled=false;let count=0;let timer:ReturnType<typeof setTimeout>;
    const poll=async()=>{if(cancelled || document.hidden)return;try{const r=await call({action:"activity",activityId:activity.id});if(!cancelled && r.activity)applyActivity(r.activity);}catch(e){if(!cancelled)setError(e instanceof Error?e.message:"Connection interrupted.");}if(!cancelled && ++count<30)timer=setTimeout(poll,Math.min(15000,3000+count*1000));};
    timer=setTimeout(poll,3500);return()=>{cancelled=true;clearTimeout(timer);};
  },[activity?.id,pending,call,applyActivity]);
  async function perform(op:Operation,saveFirst=false) {
    if(flight.current)return;flight.current=true;setBusy(true);setError("");const ticket=epoch.current;
    try {
      let a=activityRef.current;
      if(conflict && saveFirst)throw new Error("Resolve the draft conflict first.");
      if(saveFirst && a && JSON.stringify(answers)!==JSON.stringify(a.draft.answers)) {const s=await call({action:"draft",activityId:a.id,revision:a.revision,answers});a=s.activity!;if(dashboard)removeDraft(dashboard,a);}
      const r=await call({...op,...(a && op.activityId===a.id && saveFirst?{revision:a.revision}:{})});
      requestSync();
      if(ticket!==epoch.current)return;
      if(r.activity) {
        if(dashboard)removeDraft(dashboard,r.activity);applyActivity(r.activity,r.dashboard??dashboardRef.current);
        if(!r.dashboard && (r.activity.kind==="daily" || r.activity.kind==="weekly"))setDashboard(d=>d?{...d,[r.activity!.kind]:r.activity}:d);
      }
      if(r.dashboard){setDashboard(r.dashboard);pruneDrafts(r.dashboard);}
      if(r.export)download(r.export,"life-korean-history.json","application/json");
      if(op.action==="delete"){clearKoreanDrafts();setActivity(null);setHistory([]);setAnswers({});setConfirm(null);}
      if(op.action==="seal")setConfirm(null);
    }catch(e){setError(e instanceof Error?e.message:"Request failed. Your draft is still saved on this device.");if(op.activityId){try{const r=await call({action:"activity",activityId:op.activityId});if(ticket===epoch.current && r.activity)applyActivity(r.activity);}catch{/* existing work stays visible */}}}
    finally{flight.current=false;setBusy(false);}
  }
  const start=(kind:Kind)=>perform({action:"start",kind,key:crypto.randomUUID()});
  function edit(id:string,value:string) {const next={...answers,[id]:value};setAnswers(next);if(dashboard && activity)writeDraft(dashboard,activity,next);setSaved("Draft saved on this device; save to sync.");}
  const d=dashboard;const a=activity;
  return <div className="mx-auto max-w-5xl space-y-6 pb-10">
    <header className="life-page-header"><div><p className="v2-eyebrow">YOUR LEARNING SPACE</p><h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Korean, one day at a time.</h1><p className="mt-2 text-sm text-[var(--muted)]">Three words. Three exercises. Progress you can return to.</p></div><Button variant="outline" onClick={()=>void refresh()} disabled={busy}><RefreshCw size={16}/>Refresh</Button></header>
    <nav aria-label="Korean sections" className="flex flex-wrap gap-2">{sections.map(s=><Link key={s} to="/$module/$" params={{module:"korean",_splat:s}} className={`rounded-xl border border-[var(--border)] px-4 py-2 text-sm ${section===s?"bg-[var(--accent-soft)] text-[var(--accent)]":"bg-[var(--card)] text-[var(--muted)]"}`} aria-current={section===s?"page":undefined}>{label(s)}</Link>)}</nav>
    {error&&<div role="alert" className="rounded-xl border border-[var(--border)] border-[var(--danger)] bg-[var(--card-elevated)] p-4 text-sm">{error}<Button variant="outline" className="ml-3" onClick={()=>void refresh()} disabled={busy}>Retry refresh</Button></div>}
    {!d&&!error&&<p role="status" className="py-8 text-[var(--muted)]">Loading your saved learning space…</p>}
    {busy&&!a&&["daily","weekly","playground"].includes(section)&&<p role="status" className="text-sm text-[var(--muted)]">Preparing your activity…</p>}
    {d&&<>
      {d.settings.reminders && d.daily?.status!=="completed" && d.daily?.status!=="locked" && <p role="status" className="life-accent-surface p-4 text-sm">Your daily check-in: start or resume today’s Korean lesson. {d.weeklyAvailable && !d.weekly?.sealedAt ? "Your weekly exam window is also open." : ""}</p>}
      <div className="grid gap-3 sm:grid-cols-3"><Summary icon={<BookOpen size={18}/>} label="Daily lessons" value={`${d.completedLessons} completed`}/><Summary icon={<Languages size={18}/>} label="Introduced vocabulary" value={`${d.introducedCount} words`}/><Summary icon={<CalendarDays size={18}/>} label="Learning timezone" value={d.settings.timezone}/></div>
      <p className="text-sm text-[var(--muted)]">Future activities: {MODEL_CHOICES.find(m=>m.id===d.settings.model)?.label} · Usage {d.usage.toLocaleString()} / {d.budget.toLocaleString()} tokens today (UTC). API billing is separate from ChatGPT.</p>
      {(section==="daily"||section==="weekly")&&!a&&<section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6"><h2 className="text-xl font-semibold">{section==="daily"?"Your daily reset":"This week's check-in"}</h2><p className="my-3 text-[var(--muted)]">{section==="daily"?"Meet exactly three new words and practice them with your tutor.":d.weeklyAvailable?"Your exam covers only completed lessons from this week. Its scope stays fixed once you start.":`Exam opens ${new Date(d.weeklyOpensAt).toLocaleString()} (${d.settings.timezone}). Complete a Daily lesson to unlock it.`}</p>{(section==="daily"?d.daily:d.weekly)?.status==="locked"?<p>This period remains locked after data deletion. Playground is available.</p>:<Button disabled={busy||section==="weekly"&&!d.weeklyAvailable} onClick={()=>void start(section as Kind)}>Start {section==="daily"?"lesson":"exam"}</Button>}</section>}
      {section==="playground"&&!a&&<div className="grid gap-4 sm:grid-cols-2">{[["quiz","Covered-material quiz","A short quiz using words you have already learned."],["review","Review saved errors","Focus on material from answers that needed correction."]].map(([kind,title,body])=><section key={kind} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6"><h2 className="text-lg font-semibold">{title}</h2><p className="my-3 text-[var(--muted)]">{body} Practice stays separate from official grades.</p><Button disabled={busy} onClick={()=>void start(kind as Kind)}>Start practice</Button></section>)}</div>}
      {section==="history"&&<section className="space-y-3"><h2 className="text-xl font-semibold">Your learning history</h2>{!history.length?<p className="text-[var(--muted)]">Your history starts with your first Daily lesson. Saved unfinished work will also appear here.</p>:history.map(item=><button className="flex w-full items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--card)] p-4 text-left" key={item.id} onClick={()=>void perform({action:"activity",activityId:item.id})}><span>{label(item.kind)} · {item.periodKey}</span><span className="text-sm text-[var(--muted)]">{label(item.status)} {item.grade??""}</span></button>)}</section>}
      {a&&section!=="settings"&&<section className="space-y-5">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">{label(a.kind)} · {a.periodKey}</h2><span className="rounded-full border border-[var(--border)] px-3 py-1 text-sm">{label(a.status)}{a.readOnly&&a.status!=="completed"?" · Read only":""}</span></div><p className="mt-3 text-sm text-[var(--muted)]">Saved model: {MODEL_CHOICES.find(m=>m.id===a.model)?.label}. Deadline: {new Date(a.expiresAt).toLocaleString()} ({a.timezone}).</p><p className="mt-2 text-sm">{a.note}</p>{a.sealedAt&&a.status!=="completed"&&<p className="mt-3">Submitted — grading pending. Your final answers are saved and sealed.</p>}
          {a.job&&<div role="status" className="mt-3 space-y-2"><p>{a.job.error??"Tutor is working. You can leave and resume this saved activity."}</p>{["failed","blocked","unknown"].includes(a.job.status)&&<div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy||a.job.status==="unknown"} onClick={()=>void perform({action:"retry",activityId:a.id})}>Retry saved operation</Button>{a.job.status!=="unknown"&&<select aria-label="Explicit model override" className="rounded-lg border border-[var(--border)] bg-background p-2" defaultValue="" disabled={busy} onChange={e=>{if(e.target.value)void perform({action:"retry",activityId:a.id,model:e.target.value as Settings["model"]});}}><option value="">Choose model override (may change cost)</option>{MODEL_CHOICES.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select>}</div>}</div>}
        </div>
        {!!a.words.length&&<div className="grid gap-4 sm:grid-cols-3">{a.words.map(w=><article key={w.id} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5"><p lang="ko" className="text-3xl font-semibold">{w.hangul}</p>{d.settings.romanization&&<p className="text-sm text-[var(--muted)]">{w.romanization}</p>}<h3 className="mt-3 font-medium">{w.meaning}</h3><p className="mt-2 text-sm text-[var(--muted)]">{w.explanation}</p><p lang="ko" className="mt-4 text-lg">{w.example}</p><p className="text-sm text-[var(--muted)]">{w.translation}</p></article>)}</div>}
        {!!a.concepts.length&&<div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5"><h3 className="font-semibold">Before you practice</h3>{a.concepts.map(c=><div key={c.id} className="mt-3"><h4 className="text-sm font-medium">{c.title}</h4><p className="mt-1 text-sm text-[var(--muted)]">{c.explanation}</p></div>)}</div>}
        {conflict&&<div role="alert" className="rounded-xl border border-[var(--border)] border-amber-500 p-4"><p>A newer server draft exists. Your local answers are still preserved.</p><div className="mt-3 flex flex-wrap gap-2"><Button onClick={()=>{removeDraft(d,a);setAnswers(a.draft.answers);setConflict(null);setSaved("Using the server draft.");}}>Use server draft</Button><Button variant="outline" onClick={()=>{writeDraft(d,a,answers);setConflict(null);setSaved("Local draft selected. Save to replace the server draft.");}}>Keep local draft</Button></div></div>}
        {a.questions.map((q,index)=>{const f=a.feedback.find(f=>f.questionId===q.id);return <article key={q.id} className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5"><p className="v2-eyebrow">{index+1} · {q.type} · {q.maxPoints} points</p><h3 className="mt-2 font-medium">{q.prompt}</h3><label className="mt-4 block text-sm" htmlFor={q.id}>Your response</label><textarea id={q.id} maxLength={2000} rows={2} value={answers[q.id]??""} disabled={busy||a.readOnly||!!pending||!!conflict} onChange={e=>edit(q.id,e.target.value)} className="mt-2 w-full resize-y rounded-xl border border-[var(--border)] bg-background p-3 text-base outline-none focus:ring-2 focus:ring-[var(--accent)]"/>
          {!a.readOnly&&a.kind!=="weekly"&&<div className="mt-3 flex flex-wrap gap-2"><Button disabled={busy||!!pending||!!conflict||!answers[q.id]?.trim()} onClick={()=>void perform({action:"answer",activityId:a.id,revision:a.revision,questionId:q.id,answer:answers[q.id],key:crypto.randomUUID()},true)}>Submit answer</Button><Button variant="outline" disabled={busy||!!pending} onClick={()=>setHints(new Set([...hints,q.id]))}>Hint</Button><Button variant="ghost" disabled={busy||!!pending||!!conflict} onClick={()=>void perform({action:"reveal",activityId:a.id,revision:a.revision,questionId:q.id},true)}>Reveal solution (assisted)</Button></div>}
          {hints.has(q.id)&&<p className="mt-3 text-sm text-[var(--muted)]">{q.hint}</p>}{a.revealed[q.id]&&<div className="mt-3 rounded-xl bg-[var(--card-elevated)] p-3"><p>Solution: <span lang="ko">{a.revealed[q.id]}</span></p>{!f&&!a.readOnly&&<Button className="mt-2" variant="outline" disabled={busy||!!pending||!!conflict} onClick={()=>void perform({action:"answer",activityId:a.id,revision:a.revision,questionId:q.id,answer:a.revealed[q.id],key:crypto.randomUUID()},true)}>Acknowledge solution</Button>}</div>}
          {f&&<div className="mt-4 space-y-2 rounded-xl bg-[var(--card-elevated)] p-4"><p className="flex items-center gap-2"><Check size={16}/>{f.points} / {f.maxPoints} · {f.assisted?"Assisted":f.independentCorrect?"Independently correct":"Unassisted response"}</p><p className="text-sm">Submitted: {f.response}</p><p lang="ko">{f.corrected}</p><p className="text-sm">{f.explanation}</p><p className="text-sm text-[var(--muted)]">Next: {f.suggestion}</p>{f.flawed&&<p className="text-sm">Question flagged as ambiguous; full credit awarded.</p>}</div>}
        </article>;})}
        {!!a.questions.length&&!a.readOnly&&<div className="flex flex-wrap items-center gap-3"><Button variant="outline" disabled={busy||!!pending||!!conflict} onClick={()=>void perform({action:"draft",activityId:a.id,revision:a.revision,answers})}>Save draft to server</Button>{a.kind==="weekly"?<Button disabled={busy||!!pending||!!conflict} onClick={()=>setConfirm("seal")}>Submit final exam</Button>:<Button disabled={busy||!!pending||!!conflict||a.feedback.length!==a.questions.length} onClick={()=>void perform({action:"finish",activityId:a.id,revision:a.revision},true)}>Finish {a.kind==="daily"?"lesson":"practice"}</Button>}<p role="status" className="text-sm text-[var(--muted)]">{saved}</p></div>}
        {a.grade&&<section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6"><p className="v2-eyebrow">A LEARNING INDICATOR</p><h3 className="mt-2 text-3xl font-semibold">{a.grade} · {a.percentage?.toFixed(1)}%</h3><p className="mt-2">{a.points} / {a.maximumPoints} points</p><p className="mt-4"><strong>Strengths:</strong> {a.strengths}</p><p className="mt-2"><strong>To review:</strong> {a.mistakes}</p><p className="mt-2"><strong>Next week:</strong> {a.reviewPlan}</p></section>}
        {a.status==="completed"&&<p className="text-sm text-[var(--muted)]">Saved and locked. Review this activity any time, or continue in Playground.</p>}
        {section==="playground"&&<Button variant="outline" disabled={busy} onClick={()=>setActivity(null)}>Choose another activity</Button>}
      </section>}
      {section==="settings"&&<KoreanSettings key={`${d.ownerId}:${d.generation}`} dashboard={d} busy={busy} save={s=>void perform({action:"settings",settings:s})} exportData={()=>void perform({action:"export"})} deleteData={()=>setConfirm("delete")} importData={ids=>void perform({action:"import",materialIds:ids,confirm:true})}/>}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-5"><p className="text-sm">{d.settings.reminders?`Next daily reminder: ${new Date(d.nextDailyReminder).toLocaleString()}. Next weekly: ${new Date(d.nextWeeklyReminder).toLocaleString()}.` : "Reminders are off. Enable them in Korean Settings."}</p><p className="mt-2 text-sm text-[var(--muted)]">Save Korean Settings on your phone to select it as the single Android reminder device. Web offers in-app reminders and calendar files; delivery depends on your calendar app. Offline notifications may use stale completion state.</p><div className="mt-3 flex flex-wrap gap-2"><Button variant="outline" onClick={()=>download(calendar(d,"daily"),"korean-daily.ics","text/calendar")}>Add next lesson to calendar</Button><Button variant="outline" onClick={()=>download(calendar(d,"weekly"),"korean-weekly.ics","text/calendar")}>Add next exam to calendar</Button></div></section>
    </>}
    <Dialog open={confirm!==null} onOpenChange={open=>{if(!open&&!busy)setConfirm(null);}}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{confirm==="seal"?"Submit your final answers?":"Delete Korean learning data?"}</DialogTitle>
          <DialogDescription>{confirm==="seal"?"Your answers will be saved and sealed. You can retry grading, but cannot change the submitted exam.":"This removes learning history, drafts, progress, and pending jobs. Minimal period locks and token-budget records remain until their deadlines. Finance and status data are unaffected. Provider and database backups follow their own retention."}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={()=>setConfirm(null)}>Cancel</Button>
          <Button disabled={busy} onClick={()=>void (confirm==="delete"?perform({action:"delete",confirm:true}):perform({action:"seal",activityId:a!.id,revision:a!.revision,key:crypto.randomUUID(),confirm:true},true))}>{busy?"Saving…":"Confirm"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
function Summary({icon,label:heading,value}:{icon:React.ReactNode;label:string;value:string}){return <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] p-4"><p className="flex items-center gap-2 text-sm text-[var(--muted)]">{icon}{heading}</p><p className="mt-2 font-semibold">{value}</p></div>;}
function KoreanSettings({dashboard:d,busy,save,exportData,deleteData,importData}:{dashboard:Dashboard;busy:boolean;save:(s:Partial<Settings>)=>void;exportData:()=>void;deleteData:()=>void;importData:(ids:string[])=>void}) {
  const [s,setS]=useState({...d.settings});const [importIds,setImportIds]=useState<string[]>([]);
  useEffect(()=>setS({...d.settings}),[d.settings]);
  return <section className="space-y-5 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6"><h2 className="text-xl font-semibold">Learning settings</h2><p className="text-sm text-[var(--muted)]">English explanations for a beginner. Activities retain the model and timezone they were created with.</p><div className="grid gap-4 sm:grid-cols-2">
    <label className="space-y-2 text-sm">IANA timezone<Input aria-label="IANA timezone" value={s.pendingTimezone??s.timezone} onChange={e=>setS({...s,timezone:e.target.value,pendingTimezone:null})}/><Button size="sm" variant="outline" onClick={()=>setS({...s,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,pendingTimezone:null})}>Use this device's timezone</Button></label>
    <label className="space-y-2 text-sm">Future model<select aria-label="Future model" className="block w-full rounded-lg border border-[var(--border)] bg-background p-2" value={s.model} onChange={e=>setS({...s,model:e.target.value as Settings["model"]})}>{MODEL_CHOICES.map(m=><option value={m.id} key={m.id}>{m.label}</option>)}</select></label>
    <label className="space-y-2 text-sm">Exam opening weekday<select aria-label="Exam opening weekday" className="block w-full rounded-lg border border-[var(--border)] bg-background p-2" value={s.pendingOpeningDay??s.openingDay} onChange={e=>setS({...s,openingDay:Number(e.target.value),pendingOpeningDay:null})}>{["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"].map((day,i)=><option key={day} value={i+1}>{day}</option>)}</select></label>
    {(["dailyTime","weeklyTime","quietStart","quietEnd"] as const).map(k=><label key={k} className="space-y-2 text-sm">{{dailyTime:"Daily reminder",weeklyTime:"Weekly reminder",quietStart:"Quiet hours begin",quietEnd:"Quiet hours end"}[k]}<Input type="time" value={s[k]} onChange={e=>setS({...s,[k]:e.target.value})}/></label>)}
    <label className="space-y-2 text-sm">Daily token budget (UTC)<Input type="number" min={1000} max={200000} value={s.dailyTokenBudget} onChange={e=>setS({...s,dailyTokenBudget:Number(e.target.value)})}/></label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.reminders} onChange={e=>setS({...s,reminders:e.target.checked})}/>Enable reminders on the Android device</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.romanization} onChange={e=>setS({...s,romanization:e.target.checked})}/>Show optional romanization</label>
  </div>{d.settings.timezoneEffectiveAt&&<p className="text-sm">Timezone changes to {d.settings.pendingTimezone} at {new Date(d.settings.timezoneEffectiveAt).toLocaleString()}. Existing deadlines stay fixed.</p>}{d.settings.openingEffectiveAt&&<p className="text-sm">Exam opening-day change takes effect {new Date(d.settings.openingEffectiveAt).toLocaleString()}.</p>}<p className="text-sm text-[var(--muted)]">Timezone and opening-day edits apply at next Monday midnight in the current learning timezone. A backward clock shift may defer a new official attempt until the previous saved period expires.</p><Button disabled={busy} onClick={()=>save({...s,timezone:s.pendingTimezone??s.timezone,openingDay:s.pendingOpeningDay??s.openingDay})}>Save learning settings</Button>
    <hr/><h3 className="font-semibold">Already learned elsewhere?</h3><p className="text-sm text-[var(--muted)]">Select reviewed catalog words you already know. Imports unlock practice, but only completed Daily coverage enters an official exam.</p><div className="grid max-h-44 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">{d.catalog.map(w=><label key={w.id} className="flex gap-2 text-sm"><input type="checkbox" checked={importIds.includes(w.id)} onChange={e=>setImportIds(e.target.checked?[...importIds,w.id]:importIds.filter(id=>id!==w.id))}/>{w.hangul} · {w.meaning}</label>)}</div><Button variant="outline" disabled={busy||!importIds.length} onClick={()=>importData(importIds)}>Confirm reviewed imports</Button>
    <hr/><h3 className="font-semibold">Your learning data</h3><p className="text-sm text-[var(--muted)]">The tutor receives only the relevant activity, known concepts, and submitted responses. New requests do not store Responses API state with OpenAI. Saved lessons and drafts stay in this app; provider retention and database backups apply.</p><div className="flex flex-wrap gap-3"><Button variant="outline" disabled={busy} onClick={exportData}>Export learning history</Button><Button variant="destructive" disabled={busy} onClick={deleteData}>Delete learning data</Button></div>
  </section>;
}
