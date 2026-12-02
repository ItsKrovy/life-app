import { useId } from "react";
import { Coins, Trophy } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getSkillProgress, SKILL_LEVELS } from "./lib/commander-skills";
import { setCommanderSkillLevel, setCommanderUsesGoldHeads } from "./lib/store";
import { getCommanderSkillLevels, type Commander } from "./lib/types";

export function CommanderSkills({ commander }: { commander: Commander }) {
  const id = useId();
  const levels = getCommanderSkillLevels(commander);
  const { invested, remaining, expertised } = getSkillProgress(levels);
  const usesGoldHeads = commander.usesGoldHeads !== false;

  return <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-3 rounded-xl border border-border bg-background/60 p-3 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h4 id={`${id}-title`} className="text-sm font-semibold">Ур чадвар<span className="sr-only"> · {commander.name}</span></h4>
      {expertised && <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
        <Trophy aria-hidden="true" size={14} />Expertise
      </span>}
    </div>

    {commander.maxedAt === null ? <div className="grid grid-cols-4 gap-1.5 sm:gap-2.5">
      {levels.map((level, slot) => {
        const fieldId = `${id}-skill-${slot}`;
        return <div key={fieldId} className="min-w-0 space-y-1.5">
          <Label htmlFor={fieldId} className="block text-[11px] leading-tight text-muted-foreground sm:text-xs">Чадвар {slot + 1}</Label>
          <Select value={String(level)} onValueChange={value => setCommanderSkillLevel(commander.id, slot, Number(value))}>
            <SelectTrigger id={fieldId} className="min-h-11 w-full gap-0 bg-background px-1.5 font-semibold tabular-nums sm:px-2.5">
              <SelectValue>{level}{level === 0 && <span className="sr-only"> · Түгжээтэй</span>}</SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              {(slot === 0 ? SKILL_LEVELS.slice(1) : SKILL_LEVELS).map(option =>
                <SelectItem key={option} value={String(option)} className="min-h-9">{option === 0 ? "0 · Түгжээтэй" : option}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>;
      })}
    </div> : <dl className="grid grid-cols-4 gap-1.5 sm:gap-2.5">
      {levels.map((level, slot) => <div key={slot} className="min-w-0 space-y-1.5">
        <dt className="text-[11px] leading-tight text-muted-foreground sm:text-xs">Чадвар {slot + 1}</dt>
        <dd className="rounded-lg border border-border px-2 py-1.5 text-sm font-semibold tabular-nums">{level}</dd>
      </div>)}
    </dl>}

    <div className="space-y-2.5 border-t border-border pt-2">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <Label htmlFor={`${id}-gold-heads`} className="cursor-pointer gap-2 text-xs leading-snug">
          <Coins aria-hidden="true" size={15} className="shrink-0 text-amber-700 dark:text-amber-300" />Legendary алтан баримлын тооцоо
        </Label>
        <Switch id={`${id}-gold-heads`} checked={usesGoldHeads}
          onCheckedChange={checked => setCommanderUsesGoldHeads(commander.id, checked)} />
      </div>
      {usesGoldHeads && <>
        <dl aria-label="Алтан баримлын тооцоо" aria-live="polite" className="grid grid-cols-2 divide-x divide-amber-600/20 rounded-lg bg-amber-500/10">
          <div className="flex min-w-0 flex-col justify-between gap-1 p-2.5 sm:p-3">
            <dt className="text-xs text-muted-foreground">Зарцуулсан</dt>
            <dd className="text-xl font-semibold tabular-nums text-amber-800 dark:text-amber-200">{invested}</dd>
          </div>
          <div className="flex min-w-0 flex-col justify-between gap-1 p-2.5 sm:p-3">
            <dt className="text-xs text-muted-foreground">Expertise хүртэл үлдсэн</dt>
            <dd className="text-xl font-semibold tabular-nums text-amber-800 dark:text-amber-200">{remaining}</dd>
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">Жанжин дуудсаны дараах ур чадварын өртөг.</p>
      </>}
    </div>
  </section>;
}
