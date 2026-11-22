import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { ArrowDown, ArrowRightLeft, ArrowUp, CalendarDays, Check, ChevronDown, Clock3, Crown, Flag, Gift, ListOrdered, NotebookPen, Pause, Play, Plus, Shield, Swords, Trash2, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FortRewardsPage } from "./fort-rewards";
import { GearingPage } from "./gearing";
import { SpeedupsPage } from "./speedups";
import { Textarea } from "@/components/ui/textarea";
import { addCommander, gamingStore, maxCommander, moveCommander, pauseCommander, removeCommander, setCommanderNote, setCommanderStartDate, startCommander, switchCommander } from "./lib/store";
import { durationLabel, investedDuration, isActiveCommander, isCommanderPaused, type Commander } from "./lib/types";
import { AddQueueNote, QueueNoteDialog, QueueNoteRow, SavedQueueNotes } from "./queue-notes";

const suggestedNames = ["Alexander the Great", "Björn Ironside", "Cao Cao", "Charles Martel", "Joan of Arc", "Richard I", "Sun Tzu", "Yi Seong-Gye"];
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

function CommanderForm({ start, onAdded }: { start?: boolean; onAdded?: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const inputId = start ? "start-commander" : "queue-commander";
  function submit(event: FormEvent) {
    event.preventDefault();
    const message = addCommander(name, Boolean(start));
    setError(message ?? "");
    if (message) return;
    setName("");
    onAdded?.();
  }
  return <form onSubmit={submit} className="space-y-2">
    <Label htmlFor={inputId} className={start ? "" : "sr-only"}>{start ? "Commander name" : "Add commander to queue"}</Label>
    <div className="flex items-center gap-2">
      <Input id={inputId} value={name} list="rok-commander-names" autoComplete="off" maxLength={100}
        placeholder="Commander name" className="h-10" aria-invalid={Boolean(error)}
        aria-describedby={error ? `${inputId}-error` : undefined}
        onChange={event => { setName(event.target.value); setError(""); }} />
      <Button type="submit" variant={start ? "default" : "secondary"} className="h-10">
        {start ? <Flag /> : <Plus />}{start ? "Start" : "Add"}
      </Button>
    </div>
    {error && <p id={`${inputId}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
  </form>;
}

function StartDialog() {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button className="h-10"><Plus />Start investment</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Start an investment</DialogTitle>
        <DialogDescription>Choose a commander to start tracking time to max.</DialogDescription>
      </DialogHeader>
      <CommanderForm start onAdded={() => setOpen(false)} />
    </DialogContent>
  </Dialog>;
}

function ConfirmAction({ commander, remove = false }: { commander: Commander; remove?: boolean }) {
  const queued = commander.startedAt === null;
  const action = remove ? (queued ? "Remove from queue" : "Remove commander") : "Mark as maxed";
  return <Dialog>
    <DialogTrigger asChild>{remove
      ? <Button size={queued ? "icon" : "default"} variant="ghost" title={action}
          aria-label={`Remove ${commander.name}${queued ? " from queue" : ""}`}><Trash2 />{!queued && "Remove"}</Button>
      : <Button variant="outline"><Check />{action}</Button>}
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{remove ? `Remove ${commander.name}?` : `Maxed ${commander.name}?`}</DialogTitle>
        <DialogDescription>{remove
          ? (queued ? "This removes the queued commander and their note." : "This deletes the investment and its note without recording it as maxed.")
          : "This records the finish time and moves the commander to your investment history."}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
        <DialogClose asChild><Button variant={remove ? "destructive" : "default"} onClick={() => remove ? removeCommander(commander.id) : maxCommander(commander.id)}>{action}</Button></DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function localDateTime(timestamp: number) {
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function EditStartDateButton({ commander, onEdit }: { commander: Commander; onEdit: (commander: Commander) => void }) {
  return <Button id={`edit-start-date-${commander.id}`} variant="outline" onClick={() => onEdit(commander)}>
    <CalendarDays />Edit start date
  </Button>;
}

function EditStartDate({ commander, onClose }: { commander: Commander; onClose: () => void }) {
  const [initialDate] = useState(() => localDateTime(commander.startedAt!));
  const [date, setDate] = useState(initialDate);
  const [error, setError] = useState("");
  const inputId = `start-date-${commander.id}`;
  const pausedAt = commander.pauses?.find(pause => pause.resumedAt === null)?.pausedAt;
  function submit(event: FormEvent) {
    event.preventDefault();
    if (date === initialDate) {
      onClose();
      return;
    }
    const startedAt = date === localDateTime(commander.startedAt!) ? commander.startedAt! : new Date(date).getTime();
    const message = setCommanderStartDate(commander.id, startedAt);
    setError(message ?? "");
    if (!message) onClose();
  }
  return <Dialog open onOpenChange={nextOpen => { if (!nextOpen) onClose(); }}>
    <DialogContent onCloseAutoFocus={event => {
      event.preventDefault();
      const trigger = document.getElementById(`edit-start-date-${commander.id}`);
      const details = trigger?.closest("details");
      if (details) details.open = true;
      trigger?.focus();
    }}>
      <DialogHeader>
        <DialogTitle>Edit start date for {commander.name}</DialogTitle>
        <DialogDescription>Set when you began investing, using this device’s local date and time.</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor={inputId}>Start date</Label>
          <Input id={inputId} type="datetime-local" required value={date}
            min={localDateTime(0)} max={localDateTime(Math.min(commander.maxedAt ?? pausedAt ?? Date.now(), Date.now()))}
            aria-invalid={Boolean(error)} aria-describedby={error ? `${inputId}-error` : undefined}
            onChange={event => { setDate(event.target.value); setError(""); }} />
          {error && <p id={`${inputId}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
          <Button type="submit">Save changes</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function CommanderNote({ commander }: { commander: Commander }) {
  const id = `note-${commander.id}`;
  return <div className="space-y-2">
    <Label htmlFor={id} className="gap-2 text-xs text-muted-foreground"><NotebookPen size={14} />Commander note</Label>
    <Textarea id={id} aria-label={`Note for ${commander.name}`} value={commander.note} rows={2}
      placeholder="Skill goals, pairings, or sculptures to save…"
      className="min-h-16 resize-y bg-background/60"
      onChange={event => setCommanderNote(commander.id, event.target.value)} />
  </div>;
}

function usePlannerClock(running: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setTick(tick => tick + 1), 15_000);
    return () => window.clearInterval(timer);
  }, [running]);
  // Store edits also render between ticks, including a pause or a switch.
  return Date.now();
}

function InvestmentAction({ commander, hasActive }: { commander: Commander; hasActive: boolean }) {
  const paused = isCommanderPaused(commander);
  return <Button variant="outline" size="sm" aria-label={hasActive ? `Switch to ${commander.name}` : undefined}
    onClick={() => hasActive ? switchCommander(commander.id) : startCommander(commander.id)}>
    {hasActive ? <ArrowRightLeft /> : paused ? <Play /> : <Flag />}
    {hasActive ? "Switch here" : paused ? "Resume" : "Start"}
  </Button>;
}

function PausedCommander({ commander, hasActive, now, onEdit }: {
  commander: Commander; hasActive: boolean; now: number; onEdit: (commander: Commander) => void;
}) {
  return <li className="rounded-lg border border-border">
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg p-3 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <Pause className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 break-words font-medium">{commander.name}
          <span className="mt-0.5 block text-xs font-normal text-muted-foreground">Paused · {durationLabel(investedDuration(commander, now))} invested</span>
        </span>
        <ChevronDown size={16} className="shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-border px-3 py-3">
        <CommanderNote commander={commander} />
        <div className="flex flex-wrap items-center gap-2">
          <InvestmentAction commander={commander} hasActive={hasActive} />
          <EditStartDateButton commander={commander} onEdit={onEdit} />
          <ConfirmAction commander={commander} remove />
        </div>
      </div>
    </details>
  </li>;
}

function QueuedCommander({ commander, index, count, canStart, estimatedFinish }: {
  commander: Commander; index: number; count: number; canStart: boolean; estimatedFinish: number | null;
}) {
  return <details className="group rounded-lg border border-border">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg p-3 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted font-mono text-xs tabular-nums">{String(index + 1).padStart(2, "0")}</span>
        <span className="min-w-0 flex-1 break-words font-medium">{commander.name}
          {estimatedFinish !== null && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">Est. max {dateFormat.format(estimatedFinish)}</span>}
        </span>
        {index === 0 && <span className="text-xs font-medium text-teal-700 dark:text-teal-300">Up next</span>}
        <ChevronDown size={16} className="shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-border px-3 py-3">
        <CommanderNote commander={commander} />
        <div className="flex flex-wrap items-center gap-1">
          <InvestmentAction commander={commander} hasActive={!canStart} />
          <div className="ml-auto flex gap-1">
            <Button variant="ghost" size="icon" aria-label={`Move ${commander.name} up`} title="Move up" disabled={index === 0} onClick={() => moveCommander(commander.id, -1)}><ArrowUp /></Button>
            <Button variant="ghost" size="icon" aria-label={`Move ${commander.name} down`} title="Move down" disabled={index + 1 === count} onClick={() => moveCommander(commander.id, 1)}><ArrowDown /></Button>
            <ConfirmAction commander={commander} remove />
          </div>
        </div>
      </div>
  </details>;
}

function CommanderPlanner() {
  const data = useSyncExternalStore(gamingStore.subscribe, gamingStore.get, gamingStore.getServer);
  const [editingCommander, setEditingCommander] = useState<Commander | null>(null);
  const [reminderDraft, setReminderDraft] = useState<{ commander: Commander; position?: "after" } | null>(null);
  function openQueueNote(commander: Commander, position?: "after") {
    setReminderDraft({ commander, position });
  }
  const commanderToEdit = editingCommander && (data.commanders.find(c => c.id === editingCommander.id) ?? editingCommander);
  const active = data.commanders.filter(isActiveCommander);
  const paused = data.commanders.filter(isCommanderPaused);
  const queue = data.commanders.filter(c => c.startedAt === null);
  const queueNotes = data.queueNotes ?? [];
  const savedNotes = queueNotes.filter(note => note.movedAt !== null).sort((a, b) => a.movedAt! - b.movedAt!);
  const history = data.commanders.filter(c => c.maxedAt !== null).sort((a, b) => b.maxedAt! - a.maxedAt!);
  const next = queue[0];
  const now = usePlannerClock(Boolean(active.length || next));
  const average = history.length ? history.reduce((sum, c) => sum + investedDuration(c, now), 0) / history.length : null;
  const queueStartsAt = Math.max(now, ...active.map(c => now + Math.max(0, (average ?? 0) - investedDuration(c, now))));

  return <div className="space-y-5">
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <Card className="gap-5 p-5 sm:p-6">
        <h2 className="flex items-center gap-2.5 text-lg font-semibold"><Swords className="size-5 text-teal-700 dark:text-teal-300" />Active investment</h2>
        {active.length ? active.map(c => <article key={c.id} className="space-y-4">
          <div className="rounded-xl border border-teal-600/20 bg-teal-600/5 p-4">
            <h3 className="break-words font-serif text-3xl">{c.name}</h3>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-medium"><Clock3 size={14} />{durationLabel(investedDuration(c, now))}</span>
              <span>Started {dateFormat.format(c.startedAt!)}</span>
            </div>
          </div>
          <CommanderNote commander={c} />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => pauseCommander(c.id)}><Pause />Pause</Button>
            <ConfirmAction commander={c} />
            <EditStartDateButton commander={c} onEdit={setEditingCommander} />
            <ConfirmAction commander={c} remove />
          </div>
        </article>) : <div className="flex flex-col items-start gap-4 rounded-xl border border-teal-600/20 bg-teal-600/5 p-5">
          <div>
            <h3 className="break-words font-serif text-2xl">{next ? next.name : "Choose a commander"}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{next ? "First in your investment queue." : "Start the clock when you begin investing."}</p>
          </div>
          {next ? <Button className="h-10" onClick={() => startCommander(next.id)}><Flag />Start investment</Button> : <StartDialog />}
        </div>}
      </Card>
      <Card className="gap-4 p-5 sm:p-6">
        <h2 id="investment-queue-title" tabIndex={-1} className="flex items-center gap-2.5 text-lg font-semibold"><ListOrdered className="size-5 text-teal-700 dark:text-teal-300" />Investment queue</h2>
        <CommanderForm />
        {queue.length ? <><ol aria-label="Investment queue" className="space-y-2">{queue.map((c, index) => {
          const notes = queueNotes.filter(note => note.movedAt === null && note.beforeCommanderId === c.id);
          const beforeNotes = notes.filter(note => note.position !== "after");
          const afterNotes = notes.filter(note => note.position === "after");
          return <li key={c.id} className="space-y-2">
            <AddQueueNote commander={c} onAdd={openQueueNote} />
            {beforeNotes.length > 0 && <ul aria-label={`Pairing reminders before ${c.name}`} className="space-y-2">
              {beforeNotes.map(note => <QueueNoteRow key={note.id} note={note} commanderName={c.name} />)}
            </ul>}
            <QueuedCommander commander={c} index={index} count={queue.length}
              canStart={!active.length} estimatedFinish={average === null ? null : queueStartsAt + average * (index + 1)} />
            {index + 1 === queue.length && <AddQueueNote commander={c} position="after" onAdd={openQueueNote} />}
            {afterNotes.length > 0 && <ul aria-label={`Pairing reminders after ${c.name}`} className="space-y-2">
              {afterNotes.map(note => <QueueNoteRow key={note.id} note={note} commanderName={c.name} />)}
            </ul>}
          </li>;
        })}</ol>
          {average !== null && <p className="text-xs text-muted-foreground">Estimates use your average time to max and assume consecutive investments.</p>}</>
          : <p className="text-sm text-muted-foreground">Add the commanders you want to invest in next.</p>}
      </Card>
    </div>
    <SavedQueueNotes notes={savedNotes} />
    {paused.length > 0 && <Card className="gap-4 p-5 sm:p-6">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2.5 text-lg font-semibold"><Pause className="size-5 text-teal-700 dark:text-teal-300" />Paused investments</h2>
        <p className="text-xs text-muted-foreground">Resume when you’re ready. Paused time does not count toward your investment.</p>
      </div>
      <ul aria-label="Paused investments" className="space-y-2">
        {paused.map(c => <PausedCommander key={c.id} commander={c} hasActive={Boolean(active.length)} now={now} onEdit={setEditingCommander} />)}
      </ul>
    </Card>}
    <Card className="gap-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2.5 text-lg font-semibold"><Trophy className="size-5 text-amber-700 dark:text-amber-300" />Maxed commanders</h2>
        {average !== null && <p className="text-xs text-muted-foreground">Average time to max · {durationLabel(average)}</p>}
      </div>
      {history.length ? <div className="divide-y divide-border">{history.map(c => <details className="group" key={c.id}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-md py-3 [&::-webkit-details-marker]:hidden">
          <span className="grid size-8 place-items-center rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300"><Crown size={16} /></span>
          <span className="min-w-0 flex-1 break-words font-medium">{c.name}</span>
          <span className="text-sm font-medium tabular-nums">{durationLabel(investedDuration(c, now))}</span>
          <ChevronDown size={16} className="shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-3 pb-4">
          <p className="text-xs text-muted-foreground">Started {dateFormat.format(c.startedAt!)} · Maxed {dateFormat.format(c.maxedAt!)}</p>
          <EditStartDateButton commander={c} onEdit={setEditingCommander} />
          <CommanderNote commander={c} />
        </div>
      </details>)}</div> : <p className="text-sm text-muted-foreground">Mark a commander as maxed to record how long the investment took.</p>}
    </Card>
    {commanderToEdit && <EditStartDate key={commanderToEdit.id} commander={commanderToEdit} onClose={() => setEditingCommander(null)} />}
    {reminderDraft && <QueueNoteDialog key={`${reminderDraft.commander.id}-${reminderDraft.position ?? "before"}`}
      commander={reminderDraft.commander} position={reminderDraft.position}
      queued={queue.some(c => c.id === reminderDraft.commander.id)} onClose={() => setReminderDraft(null)} />}
  </div>;
}

export function GamingPage() {
  const [tab, setTab] = useState("commanders");
  const tabClassName = "h-10 min-w-0 px-1 text-xs sm:px-4 sm:text-sm [&_svg]:hidden sm:[&_svg]:block";
  return <div className="space-y-5">
    <datalist id="rok-commander-names">{suggestedNames.map(name => <option key={name} value={name} />)}</datalist>
    <header className="relative isolate flex min-h-48 items-end overflow-hidden rounded-2xl bg-teal-950 px-6 py-7 text-white sm:min-h-56 sm:px-9 sm:py-8">
      <img alt="" src="/gaming/kingdom.webp" fetchPriority="high" className="absolute inset-0 -z-20 size-full object-cover object-[72%_50%]" />
      <div className="absolute inset-0 -z-10 bg-linear-to-r from-[#092022]/90 via-[#122522]/45 to-transparent" />
      <div>
        <p className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-amber-200 uppercase"><Crown size={16} />Rise of Kingdoms planner</p>
        <h1 className="font-serif text-4xl leading-tight tracking-tight sm:text-6xl">Rise of Kingdoms</h1>
      </div>
    </header>
    <Tabs value={tab} onValueChange={setTab} className="gap-5">
      <TabsList aria-label="Rise of Kingdoms planners"
        className="grid w-full grid-cols-[1.2fr_repeat(3,minmax(0,1fr))] gap-0.5 group-data-horizontal/tabs:h-auto sm:inline-flex sm:w-fit">
        <TabsTrigger value="commanders" className={tabClassName}><Swords />Commanders</TabsTrigger>
        <TabsTrigger value="gearing" className={tabClassName}><Shield />Gearing</TabsTrigger>
        <TabsTrigger value="speedups" className={tabClassName}><Clock3 />Speedups</TabsTrigger>
        <TabsTrigger value="rewards" className={tabClassName}><Gift />Rewards</TabsTrigger>
      </TabsList>
      <TabsContent value="commanders" forceMount className="data-[state=inactive]:hidden"><CommanderPlanner /></TabsContent>
      <TabsContent value="gearing" forceMount className="data-[state=inactive]:hidden"><GearingPage /></TabsContent>
      <TabsContent value="speedups" forceMount className="data-[state=inactive]:hidden"><SpeedupsPage active={tab === "speedups"} /></TabsContent>
      <TabsContent value="rewards" forceMount className="data-[state=inactive]:hidden"><FortRewardsPage /></TabsContent>
    </Tabs>
  </div>;
}
