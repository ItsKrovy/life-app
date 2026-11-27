import { useId, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { MotionConfig, Reorder, useDragControls } from "framer-motion";
import { ChevronRight, GripVertical, NotebookPen } from "lucide-react";
import { moveNote } from "../lib/store";
import { formatNoteMoney, noteTotals, type Note } from "../lib/types";

export function NoteList({ notes, locked }: { notes: Note[]; locked: boolean }) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const draftOrder = useRef<string[] | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const instructionsId = useId();
  // Dragging stages identifiers only. Incoming edits, additions, and deletions
  // still render from the current store, and a drop saves just the moved note.
  const byId = new Map(notes.map((note) => [note.id, note]));
  const activeDraft = !locked && draggedId && byId.has(draggedId) ? draft : null;
  const draftIds = new Set(activeDraft);
  const ordered = activeDraft === null ? notes : [
    ...activeDraft.flatMap((id) => byId.has(id) ? [byId.get(id)!] : []),
    ...notes.filter((note) => !draftIds.has(note.id)),
  ];

  function clearDrag() {
    draftOrder.current = null;
    setDraft(null);
    setDraggedId(null);
  }

  function finishDrag(id: string) {
    const order = draftOrder.current?.filter((value) => byId.has(value));
    if (!locked && order?.includes(id)) {
      const index = order.indexOf(id);
      moveNote(id, order[index + 1] ?? null);
      setAnnouncement(`${byId.get(id)?.title.trim() || "Untitled note"} байршил руу шилжсэн ${index + 1}.`);
    }
    clearDrag();
  }

  function moveWithKeyboard(id: string, key: string) {
    const index = notes.findIndex((note) => note.id === id);
    let target: number;
    if (key === "ArrowUp") target = Math.max(0, index - 1);
    else if (key === "ArrowDown") target = Math.min(notes.length - 1, index + 1);
    else if (key === "Home") target = 0;
    else target = notes.length - 1;
    if (locked || target === index) return;
    const others = notes.filter((note) => note.id !== id);
    moveNote(id, others[target]?.id ?? null);
    setAnnouncement(`${byId.get(id)?.title.trim() || "Untitled note"} байршил руу шилжсэн ${target + 1}.`);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <p>{notes.length} {notes.length === 1 ? "тэмдэглэл" : "тэмдэглэл"}</p>
        <p>Захиалгаар татаарай · хамгийн өндөр нэн тэргүүтэй нь эхлээд</p>
      </div>
      <p id={instructionsId} className="sr-only">
        Энэ гарын авлагаг дахин дараалхын тулд татаж аваарай. Та мөн Үүнээс дээш болон Доор бууны түлхүүрүүд, Дээд хэсэгт шилжих эх хуудас эсвэл Доод хэсэгт шилжих төгсгөлүүдийг ашиглаж болно.
      </p>
      <MotionConfig reducedMotion="user">
        <Reorder.Group
          axis="y"
          aria-label="Ач холбогдлоор эрэмбэлсэн тэмдэглэл"
          className="space-y-3"
          values={ordered.map((note) => note.id)}
          onReorder={(ids) => {
            if (locked) return;
            draftOrder.current = ids;
            setDraft(ids);
          }}
        >
          {ordered.map((note, index) => (
            <NoteRow
              key={note.id}
              note={note}
              position={index + 1}
              locked={locked}
              instructionsId={instructionsId}
              onDragStart={() => {
                clearDrag();
                setDraggedId(note.id);
              }}
              onDrop={() => finishDrag(note.id)}
              onCancel={clearDrag}
              onMove={(key) => moveWithKeyboard(note.id, key)}
            />
          ))}
        </Reorder.Group>
      </MotionConfig>
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
    </div>
  );
}

function NoteRow({ note, position, locked, instructionsId, onDragStart, onDrop, onCancel, onMove }: {
  note: Note;
  position: number;
  locked: boolean;
  instructionsId: string;
  onDragStart: () => void;
  onDrop: () => void;
  onCancel: () => void;
  onMove: (key: string) => void;
}) {
  const controls = useDragControls();
  const name = note.title.trim() || "Untitled note";
  const preview = note.body.trim().replace(/\s+/g, " ") || note.items.map((item) => item.text).join(" · ") || "Empty note";
  const done = note.items.filter((item) => item.checked).length;
  const totals = noteTotals(note);

  return (
    <Reorder.Item
      value={note.id}
      dragListener={false}
      dragControls={controls}
      dragMomentum={false}
      layout="position"
      onDragStart={onDragStart}
      onDragEnd={onDrop}
      onPointerCancel={onCancel}
      className="life-surface relative flex min-w-0 items-center gap-1 pr-2 transition-colors hover:border-amber-500/30 sm:gap-2 sm:pr-4"
      whileDrag={{ boxShadow: "0 12px 32px rgb(0 0 0 / 20%)" }}
    >
      <button
        type="button"
        disabled={locked}
        aria-label={`Дахин захиалгалах ${name}`}
        aria-describedby={instructionsId}
        className="ml-1 inline-flex min-h-11 min-w-11 touch-none items-center justify-center rounded-xl text-muted-foreground active:cursor-grabbing enabled:cursor-grab enabled:hover:bg-amber-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-30 sm:ml-2"
        onPointerDown={(event) => {
          if (!locked && event.isPrimary && event.button === 0) controls.start(event);
        }}
        onKeyDown={(event) => {
          if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
            event.preventDefault();
            onMove(event.key);
          }
        }}
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <Link
        to="/$module/$"
        params={{ module: "notes", _splat: note.id }}
        aria-label={`Нээх ${name}`}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl py-4 pr-1 focus-visible:outline-2 focus-visible:outline-offset-2 sm:gap-4"
      >
        <span aria-hidden="true" className="hidden size-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-500 sm:flex">
          <NotebookPen size={21} />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="truncate font-semibold">{name}</h2>
          <p className="truncate text-sm text-muted-foreground">{preview}</p>
          {note.items.length > 0 && (
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{done} нь {note.items.length} шалгасан</span>
              {totals.priced > 0 && <span>{formatNoteMoney(totals.total, note.currency)} тооцоолсон</span>}
            </p>
          )}
        </div>
        <span className="text-xs tabular-nums text-muted-foreground" aria-label={`Өргөдлөлт ${position}`}>
          {String(position).padStart(2, "0")}
        </span>
        <ChevronRight size={18} className="shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </Reorder.Item>
  );
}
