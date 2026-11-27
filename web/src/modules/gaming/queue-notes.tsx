import { useState, type FormEvent } from "react";
import { NotebookPen, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { addQueueNote, removeQueueNote, setQueueNote } from "./lib/store";
import type { Commander, QueueNote } from "./lib/types";

export function AddQueueNote({ commander, position, onAdd }: {
  commander: Commander; position?: "after"; onAdd: (commander: Commander, position?: "after") => void;
}) {
  return <div className="flex items-center gap-2">
    <span className="h-px flex-1 bg-border" />
    <Button id={`add-queue-note-${position ?? "before"}-${commander.id}`} variant="ghost" size="sm" aria-label={`Тэмдэглэл нэмэх ${position ?? "өмнө"} ${commander.name}`}
      className="text-xs text-muted-foreground" onClick={() => onAdd(commander, position)}>
      <Plus />Тэмдэглэл нэмэх
    </Button>
    <span className="h-px flex-1 bg-border" />
  </div>;
}

export function QueueNoteDialog({ commander, position, queued, onClose }: {
  commander: Commander; position?: "after"; queued: boolean; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const inputId = `pairing-reminder-${commander.id}`;
  function submit(event: FormEvent) {
    event.preventDefault();
    const message = addQueueNote(commander.id, text, !queued, position);
    setError(message ?? "");
    if (!message) onClose();
  }
  return <Dialog open onOpenChange={nextOpen => { if (!nextOpen) onClose(); }}>
    <DialogContent onCloseAutoFocus={event => {
      event.preventDefault();
      (document.getElementById(`add-queue-note-${position ?? "before"}-${commander.id}`) ?? document.getElementById("investment-queue-title"))?.focus();
    }}>
      <DialogHeader>
        <DialogTitle>Хослуулалтын сануулга нэмэх</DialogTitle>
        <DialogDescription>{queued
          ? `Энэ тэмдэглэл гарч ирэв ${position ?? "өмнө"} ${commander.name}. Та тэдний хөрөнгө оруулалтыг эхлүүлэхдээ энэ нь төлөвлөгчийн доор шилжинэ.`
          : "Энэ командлагч эгзэгтэй байхаа больсон. Үүний оронд энэ сануулгаг төлөвлөгчийн доор хадгална уу."}</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor={inputId}>Хослуулалтын сануулга</Label>
          <Textarea id={inputId} value={text} rows={3} placeholder="Жишээлбэл, Сан Цуг Жанна оф Арктай хослуулан"
            aria-invalid={Boolean(error)} aria-describedby={error ? `${inputId}-error` : undefined}
            onChange={event => { setText(event.target.value); setError(""); }} />
          {error && <p id={`${inputId}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <DialogClose asChild><Button type="button" variant="outline">Цуцлах</Button></DialogClose>
          <Button type="submit"><Plus />{queued ? "Тэмдэглэл нэмэх" : "Сануулга хадгалах"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function QueueNoteRow({ note, commanderName }: { note: QueueNote; commanderName?: string }) {
  const label = commanderName ? `Хослуулалтын сануулга ${note.position ?? "before"} ${commanderName}` : "Савсан хослуулалтын сануулга";
  const inputId = `queue-note-${note.id}`;
  return <li aria-label={label} className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 p-2">
    <NotebookPen aria-hidden="true" className="mt-2.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
    <Label htmlFor={inputId} className="sr-only">{label}</Label>
    <Textarea id={inputId} value={note.text} rows={1} placeholder="Хослуулах сануулга…"
      className="min-h-10 min-w-0 flex-1 resize-y bg-background/60 [overflow-wrap:anywhere]"
      onChange={event => setQueueNote(note.id, event.target.value)} />
    <Button variant="ghost" size="icon" aria-label="Хослуулалтын сануулга устгах" title="Хослуулалтын сануулга устгах"
      onClick={() => removeQueueNote(note.id)}><Trash2 /></Button>
  </li>;
}

export function SavedQueueNotes({ notes }: { notes: QueueNote[] }) {
  if (!notes.length) return null;
  return <Card className="gap-4 p-5 sm:p-6">
    <div className="space-y-1">
      <h2 className="flex items-center gap-2.5 text-lg font-semibold"><NotebookPen className="size-5 text-amber-700 dark:text-amber-300" />Хослуулах сануулга</h2>
      <p className="text-xs text-muted-foreground">Таны дарааллын өмнөх тэмдэглэлүүд. хүссэн үедээ өөрчлөх эсвэл устгах.</p>
    </div>
    <ul aria-label="Савсан хослуулалтын сануулга" className="space-y-2">
      {notes.map(note => <QueueNoteRow key={note.id} note={note} />)}
    </ul>
  </Card>;
}
