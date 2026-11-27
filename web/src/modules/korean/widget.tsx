import { Link } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { GraduationCap, ArrowUpRight } from "lucide-react";
import { koreanStore } from "./lib/store";
export function KoreanWidget() {
  const data = useSyncExternalStore(koreanStore.subscribe, koreanStore.get, koreanStore.getServer);
  const latest = data.grades[0];
  return <Link to="/$module" params={{module:"korean"}} className="flex h-full flex-col gap-2"><div className="flex items-center justify-between"><GraduationCap aria-hidden size={24}/><ArrowUpRight aria-hidden size={18}/></div><h3 className="mt-5 text-xl font-semibold">Солонгос хэлний хичээл</h3><p className="mt-2 text-sm text-[var(--muted-foreground)]">{latest ? `Хамгийн сүүлийн үеийн: ${latest.score} / ${latest.total} · долоо хоног ${latest.week}` : "Шилгээгээ дасгалжуулж, долоо хоног бүрийн амжилтаа хянаарай."}</p><p className="mt-5 text-sm font-medium">Нээлттэй дадлага хуудас</p></Link>;
}
