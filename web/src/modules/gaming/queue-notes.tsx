import { useState, type FormEvent } from "react";
import { NotebookPen, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { plannerId, usePlanner } from "./planner-context";
import type { Commander, PlannerQueueNote } from "./lib/types";

export function AddQueueNote({ commander, position, onAdd }: {
  commander: Commander; position?: "after"; onAdd: (commander: Commander, position?: "after") => void;
}) {
  const { kind } = usePlanner();
  return <div className="flex items-center gap-2">
    <span className="h-px flex-1 bg-border" />
    <Button id={plannerId(kind, `add-queue-note-${position ?? "before"}-${commander.id}`)} variant="ghost" size="sm" aria-label={`Add note ${position ?? "before"} ${commander.name}`}
      className="text-xs text-muted-foreground" onClick={() => onAdd(commander, position)}>
      <Plus />Add note
    </Button>
    <span className="h-px flex-1 bg-border" />
  </div>;
}

export function QueueNoteDialog({ commander, position, queued, onClose }: {
  commander: Commander; position?: "after"; queued: boolean; onClose: () => void;
}) {
  const { kind, actions, subject, reminderLabel, reminderPlaceholder } = usePlanner();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const inputId = plannerId(kind, `pairing-reminder-${commander.id}`);
  function submit(event: FormEvent) {
    event.preventDefault();
    const message = actions.addQueueNote(commander.id, text, !queued, position);
    setError(message ?? "");
    if (!message) onClose();
  }
  return <Dialog open onOpenChange={nextOpen => { if (!nextOpen) onClose(); }}>
    <DialogContent onCloseAutoFocus={event => {
      event.preventDefault();
      (document.getElementById(plannerId(kind, `add-queue-note-${position ?? "before"}-${commander.id}`)) ?? document.getElementById(plannerId(kind, "investment-queue-title")))?.focus();
    }}>
      <DialogHeader>
        <DialogTitle>Add {reminderLabel.toLowerCase()}</DialogTitle>
        <DialogDescription>{queued
          ? `This note appears ${position ?? "before"} ${commander.name}. When you start the investment, it moves below the planner.`
          : `This ${subject} is no longer queued. Save this reminder below the planner instead.`}</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor={inputId}>{reminderLabel}</Label>
          <Textarea id={inputId} value={text} rows={3} placeholder={reminderPlaceholder}
            aria-invalid={Boolean(error)} aria-describedby={error ? `${inputId}-error` : undefined}
            onChange={event => { setText(event.target.value); setError(""); }} />
          {error && <p id={`${inputId}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <DialogClose asChild><Button type="button" variant="outline">Cancel</Button></DialogClose>
          <Button type="submit"><Plus />{queued ? "Add note" : "Save reminder"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function QueueNoteRow({ note, commanderName }: { note: PlannerQueueNote; commanderName?: string }) {
  const { kind, actions, reminderLabel } = usePlanner();
  const label = commanderName ? `${reminderLabel} ${note.position ?? "before"} ${commanderName}` : `Saved ${reminderLabel.toLowerCase()}`;
  const inputId = plannerId(kind, `queue-note-${note.id}`);
  return <li aria-label={label} className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 p-2">
    <NotebookPen aria-hidden="true" className="mt-2.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
    <Label htmlFor={inputId} className="sr-only">{label}</Label>
    <Textarea id={inputId} value={note.text} rows={1} placeholder={`${reminderLabel}…`}
      className="min-h-10 min-w-0 flex-1 resize-y bg-background/60 [overflow-wrap:anywhere]"
      onChange={event => actions.setQueueNote(note.id, event.target.value)} />
    <Button variant="ghost" size="icon" aria-label={`Delete ${reminderLabel.toLowerCase()}`} title={`Delete ${reminderLabel.toLowerCase()}`}
      onClick={() => actions.removeQueueNote(note.id)}><Trash2 /></Button>
  </li>;
}

export function SavedQueueNotes({ notes }: { notes: PlannerQueueNote[] }) {
  const { remindersLabel } = usePlanner();
  if (!notes.length) return null;
  return <Card className="gap-4 p-5 sm:p-6">
    <div className="space-y-1">
      <h2 className="flex items-center gap-2.5 text-lg font-semibold"><NotebookPen className="size-5 text-amber-700 dark:text-amber-300" />{remindersLabel}</h2>
      <p className="text-xs text-muted-foreground">Notes from earlier in your queue. Edit or delete them whenever you like.</p>
    </div>
    <ul aria-label={`Saved ${remindersLabel.toLowerCase()}`} className="space-y-2">
      {notes.map(note => <QueueNoteRow key={note.id} note={note} />)}
    </ul>
  </Card>;
}
