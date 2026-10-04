import { Link } from "@tanstack/react-router";
import { Languages, ArrowUpRight } from "lucide-react";
export function KoreanWidget() {
  return <Link to="/$module" params={{module:"korean"}} className="life-surface block p-6"><div className="flex items-center justify-between"><Languages aria-hidden size={24}/><ArrowUpRight aria-hidden size={18}/></div><h3 className="mt-5 text-xl font-semibold">A little Korean, every day.</h3><p className="mt-2 text-sm text-[var(--muted)]">Three new words, daily practice, and a weekly check-in.</p><p className="mt-5 text-sm font-medium">Open your learning space</p></Link>;
}
