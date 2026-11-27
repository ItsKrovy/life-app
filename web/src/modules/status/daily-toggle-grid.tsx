import { memo, useId, useMemo, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Flame } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DAY_MINUTES, SLOT_MINUTES, dailyGrid, heatingInSlot, toggleHeatingSlot } from "./lib/daily-grid";
import { sequenceTime } from "./lib/daily-sequence";
import type { HeaterSchedule } from "./lib/schedule";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const QUARTERS = [0, 15, 30, 45];
const HEAT_COLORS = ["#578af2", "#6bbce9", "#ffda70", "#6bbce9", "#578af2"];
const SLOT_CLASS = [
  "relative h-7 w-full min-w-0 rounded-sm border-0 bg-muted px-0 text-[10px] tabular-nums text-muted-foreground transition-none sm:h-8",
  "@[864px]:h-11 @[864px]:text-xs",
  "hover:brightness-95 dark:hover:brightness-110 disabled:opacity-100",
  "aria-[current=time]:ring-1 aria-[current=time]:ring-inset aria-[current=time]:ring-foreground/75 aria-[current=time]:focus-visible:ring-2",
  "aria-[pressed=true]:bg-(--slot-color) aria-[pressed=true]:font-bold aria-[pressed=true]:text-slate-950",
  "aria-[pressed=mixed]:bg-[color-mix(in_srgb,var(--slot-color)_35%,var(--muted))] aria-[pressed=mixed]:font-semibold aria-[pressed=mixed]:text-foreground",
].join(" ");
const time = (minute: number) => minute === DAY_MINUTES ? "24:00" : sequenceTime(minute);
const timeRange = (start: number, end: number) => `${time(start)}–${time(end)}`;

function hourColor(hour: number) {
  const band = Math.floor(hour / 6);
  return `color-mix(in srgb, ${HEAT_COLORS[band]}, ${HEAT_COLORS[band + 1]} ${hour % 6 / 6 * 100}%)`;
}

function slotStatus(minutes: number) {
  return minutes === SLOT_MINUTES ? "Асаалттай" : minutes === 0 ? "Унтраалттай" : `${minutes} мин асаалттай`;
}

export const DailyToggleGrid = memo(function DailyToggleGrid({ periods, enabled, currentMinute, onChange }: {
  periods: HeaterSchedule["periods"];
  enabled: boolean;
  currentMinute: number | null;
  onChange?: (periods: HeaterSchedule["periods"]) => void;
}) {
  const { minutes, ranges, onMinutes } = useMemo(() => dailyGrid(periods), [periods]);
  const [tabSlot, setTabSlot] = useState(0);
  const [focusedSlot, setFocusedSlot] = useState<number | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const instructions = useId();
  const currentSlot = currentMinute === null ? null : Math.floor(currentMinute / SLOT_MINUTES);
  const heatingNow = currentMinute !== null && minutes[currentMinute] === 1;
  const inspectedSlot = hoveredSlot ?? focusedSlot ?? currentSlot;
  const inspectedStart = inspectedSlot === null ? null : inspectedSlot * SLOT_MINUTES;
  const onRanges = ranges.filter(range => range.on);
  const hours = Math.floor(onMinutes / 60);
  const remainder = onMinutes % 60;
  const total = [hours ? `${hours} цаг` : "", remainder || !hours ? `${remainder} мин` : ""].filter(Boolean).join(" ");

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-heater-slot]");
    if (!target) return;
    const index = Number(target.dataset.heaterSlot);
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-heater-slot]");
    const columns = getComputedStyle(event.currentTarget).gridTemplateColumns.split(" ").length;
    const row = columns * QUARTERS.length;
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row, Home: -index, End: buttons.length - 1 - index };
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    setHoveredSlot(null);
    buttons[index + offsets[event.key]]?.focus();
  }

  return <section aria-label="Өдрийн халаагуурын хуваарь" className="space-y-3">
    <div className="flex items-end justify-between gap-3">
      <div>
        <p className="text-3xl leading-none font-semibold tracking-tight text-amber-700 tabular-nums dark:text-amber-300">{total}</p>
        <p className="mt-1 text-xs text-muted-foreground">{enabled ? "Өдөрт асаах хугацаа" : "Хуваарь идэвхтэй үед өдөрт асаах хугацаа"}</p>
      </div>
      <div className="text-right">
        <p className="text-sm font-semibold">{SLOT_MINUTES} мин</p>
        <p className="text-xs text-muted-foreground">Нэг нүдний хугацаа</p>
      </div>
    </div>

    <div className="@container space-y-3 rounded-xl border bg-background/80 p-2.5 sm:p-3">
      <div aria-hidden="true" className="space-y-1.5">
        <div className="relative h-1.5 rounded-full" style={{ backgroundImage: `linear-gradient(to right, ${HEAT_COLORS.join(", ")})` }}>
          <div className="absolute inset-0 overflow-hidden rounded-full">
            {ranges.filter(range => !range.on).map(range => <span key={range.start} className="absolute inset-y-0 bg-muted" style={{
              left: `${range.start / DAY_MINUTES * 100}%`, width: `${(range.end - range.start) / DAY_MINUTES * 100}%`,
            }} />)}
          </div>
          {currentMinute !== null && <span className="absolute -inset-y-0.5 w-0.5 rounded bg-foreground ring-1 ring-background" style={{ left: `${currentMinute / DAY_MINUTES * 100}%` }} />}
        </div>
        <div className="flex justify-between text-[10px] leading-none text-muted-foreground tabular-nums">
          {[0, 360, 720, 1080, DAY_MINUTES].map(tick => <span key={tick}>{time(tick)}</span>)}
        </div>
      </div>

      <p id={instructions} className="sr-only">Цагийн нүд хооронд сумаар шилжинэ. Асаах, унтраахын тулд Space эсвэл Enter дарна уу.</p>
      <div role="group" aria-label="Халаагуурын 15 минутын нүднүүд" aria-describedby={onChange ? instructions : undefined}
        onKeyDown={moveFocus} onPointerLeave={() => setHoveredSlot(null)}
        className="grid grid-cols-2 gap-x-1.5 gap-y-1.5 @[304px]:grid-cols-3 @[408px]:grid-cols-4 @[612px]:grid-cols-6 @[612px]:gap-y-2.5 @[864px]:grid-cols-8 @[864px]:gap-3">
        {HOURS.map(hour => <div key={hour} className="min-w-0 space-y-1" style={{ "--slot-color": hourColor(hour) } as CSSProperties}>
          <p className="text-center text-[11px] leading-none font-medium tabular-nums @[864px]:text-xs/none">{time(hour * 60)}</p>
          <div className="grid grid-cols-4 gap-0.5">
            {QUARTERS.map(quarter => {
              const start = hour * 60 + quarter;
              const index = start / SLOT_MINUTES;
              const heating = heatingInSlot(minutes, start);
              const pressed = heating === SLOT_MINUTES ? true : heating === 0 ? false : "mixed";
              const label = timeRange(start, start + SLOT_MINUTES);
              const isCurrent = currentSlot === index;
              const markerColor = isCurrent && heatingNow ? "bg-emerald-400 ring-1 ring-emerald-950" : "bg-current";
              return <Button key={quarter} type="button" variant={null} className={SLOT_CLASS}
                tabIndex={tabSlot === index ? 0 : -1} data-heater-slot={index}
                aria-label={pressed === "mixed" ? `${label}, ${slotStatus(heating)}` : label}
                title={`${label} · ${slotStatus(heating)}`}
                aria-pressed={pressed} aria-current={isCurrent ? "time" : undefined}
                disabled={!onChange}
                onFocus={() => { setTabSlot(index); setFocusedSlot(index); }}
                onBlur={() => setFocusedSlot(null)}
                onPointerEnter={event => { if (event.pointerType !== "touch") setHoveredSlot(index); }}
                onClick={() => onChange?.(toggleHeatingSlot(minutes, start))}>
                {String(quarter).padStart(2, "0")}
                {pressed !== false && <span aria-hidden="true" className={`absolute bottom-0.5 h-0.5 rounded-full ${pressed === "mixed" ? "w-1.5" : "w-0.5"} ${markerColor}`} />}
              </Button>;
            })}
          </div>
        </div>)}
      </div>
      <div className="flex min-h-4 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="flex items-center gap-1"><i aria-hidden="true" className="size-2 rounded-[2px] bg-amber-300" />Асаалттай</span>
          <span className="flex items-center gap-1"><i aria-hidden="true" className="size-2 rounded-[2px] border border-border bg-muted" />Унтраалттай</span>
          {onRanges.some(range => range.start % SLOT_MINUTES || range.end % SLOT_MINUTES) && <span className="flex items-center gap-1"><i aria-hidden="true" className="h-0.5 w-1.5 rounded-full bg-current" />Зарим минутад асаалттай</span>}
        </div>
        <span className="min-h-4 basis-full tabular-nums text-foreground lg:basis-auto">
          {inspectedStart !== null && <>
            {hoveredSlot === null && focusedSlot === null ? "Одоо · " : ""}{timeRange(inspectedStart, inspectedStart + SLOT_MINUTES)} · {slotStatus(heatingInSlot(minutes, inspectedStart))}
          </>}
        </span>
      </div>
    </div>

    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Асах хугацаанууд</h3>
        <span className="text-xs text-muted-foreground">{onRanges.length} хугацаа</span>
      </div>
      {onRanges.length > 0 && <ul className="flex flex-wrap gap-1.5" aria-label="Асах хугацаанууд">
        {(showAll ? onRanges : onRanges.slice(0, 8)).map(range => <li key={range.start} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs font-medium tabular-nums">
          <Flame aria-hidden="true" className="size-3 text-amber-700 dark:text-amber-300" />
          {timeRange(range.start, range.end)}
        </li>)}
      </ul>}
      {onRanges.length > 8 && <Button type="button" variant="ghost" size="xs" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
        {showAll ? "Цөөн хугацаа харах" : `Бүх ${onRanges.length} хугацааг харах`}
      </Button>}
    </div>
  </section>;
});
