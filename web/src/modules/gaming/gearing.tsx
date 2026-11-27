import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Check, Hammer, NotebookPen, Plus, ScrollText, Shield, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { addGear, addGearReminder, removeGear, removeGearReminder, setGearCheckpoint, setGearNote, setGearReminder } from "./lib/gearing-store";
import { gamingStore } from "./lib/store";
import { isGearComplete, type GearCheckpoint, type GearItem, type GearNote } from "./lib/types";

const dateFormat = new Intl.DateTimeFormat("mn-MN", { month: "short", day: "numeric", year: "numeric" });
const checkpoints = [
  { key: "blueprintsDone", label: "Уран зураг дууссан", Icon: ScrollText },
  { key: "forgedDone", label: "Шалгаж хийсэн", Icon: Hammer },
] as const;
const checkpointId = (id: string, checkpoint: GearCheckpoint) => `gear-${id}-${checkpoint}`;

function GearForm() {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault();
    const message = addGear(name);
    setError(message ?? "");
    if (!message) setName("");
  }
  return <form onSubmit={submit} className="space-y-2">
    <Label htmlFor="add-gear-name">Тоног төхөөрөмжийн нэр</Label>
    <div className="flex gap-2">
      <Input id="add-gear-name" value={name} autoComplete="off" maxLength={100} placeholder="Жишээлбэл, явган цэргийн зэвсэг"
        className="min-w-0 flex-1" aria-invalid={Boolean(error)} aria-describedby={error ? "add-gear-error" : undefined}
        onChange={event => { setName(event.target.value); setError(""); }} />
      <Button type="submit"><Plus />Гүүрийг нэмэх</Button>
    </div>
    {error && <p id="add-gear-error" role="alert" className="text-sm text-destructive">{error}</p>}
  </form>;
}

function RemoveGear({ item }: { item: GearItem }) {
  return <Dialog>
    <DialogTrigger asChild><Button variant="ghost" size="icon" aria-label={`Хасах ${item.name}`} title="Гүйцэтгэлийг хасах"><Trash2 /></Button></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Хасах {item.name}?</DialogTitle>
        <DialogDescription>Энэ нь тоног төхөөрөмж, түүний хяналтын цэгүүд, тэмдэглэлийг устгадаг.</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <DialogClose asChild><Button variant="outline">Цуцлах</Button></DialogClose>
        <DialogClose asChild><Button variant="destructive" onClick={() => removeGear(item.id)}>Гүйцэтгэлийг хасах</Button></DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function GearCard({ item, onCheckpoint }: {
  item: GearItem; onCheckpoint: (item: GearItem, checkpoint: GearCheckpoint, done: boolean) => void;
}) {
  const complete = isGearComplete(item);
  return <li>
    <Card className="h-full gap-4 p-5">
      <div className="flex items-start gap-3">
        <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${complete ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : "bg-teal-600/10 text-teal-700 dark:text-teal-300"}`}>
          {complete ? <Check size={18} /> : <Shield size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words font-serif text-2xl">{item.name}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{complete
            ? item.completedAt ? `Дууссан ${dateFormat.format(item.completedAt)}` : "Дууссан"
            : item.blueprintsDone ? "Материал цуглуулж, энэ тоног төхөөрөмжийг хийнэ." : "Энэ тоног төхөөрөмжийн зураг төслийг цуглуулна уу."}</p>
        </div>
        <RemoveGear item={item} />
      </div>
      <div className="space-y-3 rounded-lg border border-border p-3">
        {checkpoints.map(({ key, label, Icon }) => <div key={key} className="flex items-center justify-between gap-3">
          <Label htmlFor={checkpointId(item.id, key)} className="gap-2 text-sm"><Icon size={16} className="shrink-0 text-muted-foreground" />{label}</Label>
          <Switch id={checkpointId(item.id, key)} aria-label={`${label} зориулж ${item.name}`} checked={item[key]}
            onCheckedChange={done => onCheckpoint(item, key, done)} />
        </div>)}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`gear-note-${item.id}`} className="gap-2 text-xs text-muted-foreground"><NotebookPen size={14} />Тоног төхөөрөмжийн тэмдэглэл</Label>
        <Textarea id={`gear-note-${item.id}`} aria-label={`Үүнд тэмдэглэл ${item.name}`} value={item.note} rows={2}
          placeholder="Уран зураг, материал эсвэл командлагчийн ачаалал…" className="min-h-16 resize-y"
          onChange={event => setGearNote(item.id, event.target.value)} />
      </div>
    </Card>
  </li>;
}

function GearReminders({ notes, gear }: { notes: GearNote[]; gear: GearItem[] }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault();
    const message = addGearReminder(text);
    setError(message ?? "");
    if (!message) setText("");
  }
  return <Card className="gap-4 p-5 sm:p-6">
    <h2 className="flex items-center gap-2.5 text-lg font-semibold"><NotebookPen className="size-5 text-amber-700 dark:text-amber-300" />Тоног төхөөрөмжийн сануулга</h2>
    {notes.length > 0 && <ul aria-label="Тоног төхөөрөмжийн сануулга" className="space-y-2">{notes.map(note => {
      const item = gear.find(item => item.id === note.gearId);
      return <li key={note.id} className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          {item && <p className="text-xs text-muted-foreground">Үүнд {item.name}</p>}
          <Label htmlFor={`gear-reminder-${note.id}`} className="sr-only">Тоног төхөөрөмжийн сануулга</Label>
          <Textarea id={`gear-reminder-${note.id}`} value={note.text} rows={1} className="min-h-10 resize-y bg-background/60"
            onChange={event => setGearReminder(note.id, event.target.value)} />
        </div>
        <Button variant="ghost" size="icon" aria-label="Гүйцэтгэлийн сануулга устгах" title="Гүйцэтгэлийн сануулга устгах" onClick={() => removeGearReminder(note.id)}><Trash2 /></Button>
      </li>;
    })}</ul>}
    <form onSubmit={submit} className="space-y-2">
      <Label htmlFor="new-gear-reminder">Шинэ тоног төхөөрөмжийн сануулга</Label>
      <Textarea id="new-gear-reminder" rows={2} value={text} placeholder="Хадгалах материал, тоног төхөөрөмжийн багц эсвэл бусад төлөвлөгөө…"
        aria-invalid={Boolean(error)} aria-describedby={error ? "gear-reminder-error" : undefined}
        onChange={event => { setText(event.target.value); setError(""); }} />
      {error && <p id="gear-reminder-error" role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" variant="secondary"><Plus />Тэмдэглэл нэмэх</Button>
    </form>
  </Card>;
}

export function GearingPage() {
  const data = useSyncExternalStore(gamingStore.subscribe, gamingStore.get, gamingStore.getServer);
  const gear = data.gear ?? [];
  const pendingFocus = useRef<string | null>(null);
  const progress = gear.filter(item => !isGearComplete(item));
  const history = gear.filter(isGearComplete).sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
  function onCheckpoint(item: GearItem, checkpoint: GearCheckpoint, done: boolean) {
    if (isGearComplete(item) !== isGearComplete({ ...item, [checkpoint]: done })) {
      pendingFocus.current = checkpointId(item.id, checkpoint);
    }
    setGearCheckpoint(item.id, checkpoint, done);
  }
  useEffect(() => {
    // Keep keyboard focus on the same checkpoint when its card changes sections.
    if (!pendingFocus.current) return;
    document.getElementById(pendingFocus.current)?.focus();
    pendingFocus.current = null;
  }, [gear]);

  return <div className="space-y-5">
    <Card className="gap-4 p-5 sm:p-6">
      <div className="space-y-1">
        <h2 className="flex items-center gap-2.5 text-lg font-semibold"><Shield className="size-5 text-teal-700 dark:text-teal-300" />Үйлдвэрлэл явагдаж байна</h2>
        <p className="text-sm text-muted-foreground">Зураг төслийг цуглуулж, дараа нь хуурамчлах материалыг цуглуулаарай. Зөөврийн хэрэгслийг түүхэнд шилжүүлэхийн тулд хоёр хяналтын цэгээ дуусгах.</p>
      </div>
      <GearForm />
    </Card>
    {progress.length > 0 ? <ul aria-label="Үйлдвэрлэл явагдаж байна" className="grid gap-4 xl:grid-cols-2">
      {progress.map(item => <GearCard key={item.id} item={item} onCheckpoint={onCheckpoint} />)}
    </ul> : <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Зураг зураг болон хуушуур хийхэд зориулсан тоног төхөөрөмж нэмнэ.</p>}
    <section aria-labelledby="gear-history-title" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="gear-history-title" className="flex items-center gap-2.5 text-lg font-semibold"><Hammer className="size-5 text-amber-700 dark:text-amber-300" />Хэрэгслийн түүх</h2>
        {history.length > 0 && <span className="text-xs text-muted-foreground">{history.length} дууссан</span>}
      </div>
      {history.length > 0 ? <ul aria-label="Хэрэгслийн түүх" className="grid gap-4 xl:grid-cols-2">
        {history.map(item => <GearCard key={item.id} item={item} onCheckpoint={onCheckpoint} />)}
      </ul> : <p className="text-sm text-muted-foreground">Хоёр хяналтын цэг дууссан үед тоног төхөөрөмж энд гарч ирнэ.</p>}
    </section>
    <GearReminders notes={data.gearNotes ?? []} gear={gear} />
  </div>;
}
