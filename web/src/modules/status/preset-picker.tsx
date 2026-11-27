import { HEATER_PRESETS, presetDailyOnMinutes, type HeaterPreset } from "./lib/heater-presets";

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return hours ? `${hours} цаг${rest ? ` ${rest} мин` : ""}` : `${rest} мин`;
}

export function HeaterPresetPicker({ presetId, onSelect }: {
  presetId: string | null;
  onSelect: (preset: HeaterPreset) => void;
}) {
  return <details open className="rounded-xl border p-4">
    <summary className="cursor-pointer font-semibold">Халаагуурын 10 бэлэн хуваарь</summary>
    <div className="mt-3 space-y-3">
      <p className="text-sm text-muted-foreground">1-р түвшнийг дулаахан өдөр, 3-р түвшнийг тухайн улирлын хамгийн хүйтэн өдөр туршаарай. Халаагуур нэг удаад 45 минут хүртэл асна. Хуваарийг 15 минутын алхмаар тохируулна.</p>
      <p className="text-sm text-muted-foreground">Хуваарийг нэг өдөр туршаад өрөө хэт халуун байвал түвшнээ бууруулж, хүйтэн байвал нэмээрэй. Нам горимд халаагуур богино хугацаагаар ойр ойрхон асна.</p>
      <p className="text-sm text-muted-foreground">Сонгосон хуваарийг энд туршиж, энэ төхөөрөмжид хадгалж болно. Халаагуурын таймерыг тусад нь тохируулна уу.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {HEATER_PRESETS.map(preset => <button key={preset.id} type="button" aria-label={`Сонгох · ${preset.name}`} aria-pressed={presetId === preset.id}
          className={`space-y-1 rounded-lg border p-3 text-left text-sm ${presetId === preset.id ? "border-primary bg-muted" : "hover:bg-muted/50"}`}
          onClick={() => onSelect(preset)}>
          <span className="block font-semibold">{preset.name}</span>
          <span className="block text-muted-foreground">Асна {duration(preset.onMinutes)} · Унтарна {duration(preset.offMinutes)}</span>
          <span className="block tabular-nums">Өдөрт {duration(presetDailyOnMinutes(preset))} асаана</span>
        </button>)}
      </div>
    </div>
  </details>;
}
