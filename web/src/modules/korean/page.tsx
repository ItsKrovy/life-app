import { Link } from "@tanstack/react-router";
import { GraduationCap, NotebookPen } from "lucide-react";
import type { ModulePageProps } from "../types";
import { KoreanGrades } from "./grades";
import { KoreanPractice } from "./practice";

export function KoreanPage({ segments }: ModulePageProps) {
  const grades = segments[0] === "grades";
  const linkClass = "inline-flex min-h-11 items-center gap-2 rounded-xl px-4 py-2 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2";
  return <div className="space-y-6">
    <nav aria-label="Солонгос хэлний хичээл" className="flex gap-2 border-b pb-3">
      <Link to="/$module" params={{ module: "korean" }} aria-current={!grades ? "page" : undefined} className={`${linkClass} ${!grades ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-foreground)]" : "text-[var(--muted-foreground)] hover:bg-[var(--card-elevated)]"}`}>
        <NotebookPen size={17} aria-hidden="true" />Практик хуудас
      </Link>
      <Link to="/$module/$" params={{ module: "korean", _splat: "grades" }} aria-current={grades ? "page" : undefined} className={`${linkClass} ${grades ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent-foreground)]" : "text-[var(--muted-foreground)] hover:bg-[var(--card-elevated)]"}`}>
        <GraduationCap size={17} aria-hidden="true" />Долоо хоногийн дүн
      </Link>
    </nav>
    {grades ? <KoreanGrades /> : <KoreanPractice />}
  </div>;
}
