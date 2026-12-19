import { useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, NotebookPen, Star } from "lucide-react";
import { notesStore } from "./lib/store";
import { sortNoteItems } from "./lib/types";

export function NotesWidget() {
  const { notes } = useSyncExternalStore(notesStore.subscribe, notesStore.get, notesStore.getServer);
  const tasks = notes
    .flatMap((note) =>
      sortNoteItems(note.items)
        .filter((item) => item.text.trim())
        .map((item) => ({ ...item, noteId: note.id })),
    )
    .sort((a, b) => Number(a.checked) - Number(b.checked) || Number(b.priority) - Number(a.priority))
    .slice(0, 3);
  return (
    <section className="panel tasks">
      <div className="panel-head">
        <h2>Хийх зүйлс</h2>
        <Link className="icon edit" to="/$module" params={{ module: "notes" }} aria-label="Тэмдэглэл нээх">
          <NotebookPen size={17} />
        </Link>
      </div>
      <div className="home-notes">
        {tasks.map((item) => (
          <Link
            key={item.noteId + "/" + item.id}
            className={item.checked ? "task done" : "task"}
            to="/$module/$"
            params={{ module: "notes", _splat: item.noteId }}
          >
            <span className="task-box">{item.checked && <Check size={14} aria-label="Дууссан" />}</span>
            <span>{item.text}</span>
            {item.priority && !item.checked && <Star size={15} aria-label="Чухал" />}
          </Link>
        ))}
        {!tasks.length && <p className="empty">Хийх зүйл бүртгэгдээгүй байна.</p>}
      </div>
      <Link className="more" to="/$module" params={{ module: "notes" }}>
        Бүх тэмдэглэл <ArrowRight size={15} />
      </Link>
    </section>
  );
}
