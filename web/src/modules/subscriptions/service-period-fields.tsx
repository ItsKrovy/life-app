import { servicePeriod, serviceWindowChoices, serviceWindowHint, formatPeriod } from "./lib/period";
import { validDate, type Bill, type ServiceWindow } from "./lib/types";

const field =
  "w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring";

export function ServicePeriodFields({
  frequency,
  nextDue,
  anchorDay,
  serviceWindow,
  onChange,
}: {
  frequency: Bill["frequency"];
  nextDue: string;
  anchorDay: number;
  serviceWindow?: ServiceWindow;
  onChange: (window: ServiceWindow | undefined) => void;
}) {
  const draft: Bill = {
    id: "draft",
    name: "",
    amount: 0,
    category: "Other",
    paused: false,
    autopay: false,
    notes: "",
    frequency,
    nextDue,
    anchorDay,
    serviceWindow,
  };
  const period = validDate(nextDue) ? servicePeriod(draft) : null;
  const inverted = serviceWindow?.kind === "custom" && validDate(serviceWindow.start) && validDate(serviceWindow.end) && serviceWindow.start > serviceWindow.end;
  function selectKind(kind: string) {
    if (!kind) {
      onChange(undefined);
      return;
    }
    if (kind === "custom") {
      if (serviceWindow?.kind === "custom") return;
      const seeded = servicePeriod({ ...draft, serviceWindow: serviceWindow ?? { kind: "prepaid" } });
      const start = seeded?.start && validDate(seeded.start) ? seeded.start : validDate(nextDue) ? nextDue : "";
      const end = seeded?.end && validDate(seeded.end) ? seeded.end : start;
      onChange({
        kind: "custom",
        start,
        end,
        startDay: validDate(start) ? Number(start.slice(8)) : 1,
        endDay: validDate(end) ? Number(end.slice(8)) : 1,
      });
      return;
    }
    onChange({ kind: kind as Exclude<ServiceWindow["kind"], "custom"> });
  }
  function changeBound(bound: "start" | "end", value: string) {
    if (serviceWindow?.kind !== "custom") return;
    const next = { ...serviceWindow, [bound]: value };
    if (validDate(value)) {
      const day = Number(value.slice(8));
      if (bound === "start") next.startDay = day;
      else next.endDay = day;
    }
    onChange(next);
  }
  return (
    <fieldset className="space-y-2 rounded-xl border border-border p-3">
      <legend className="px-1 text-sm">Үйлчилгээний хугацаа</legend>
      <label className="block space-y-1 text-sm">
        <span>Энэ төлбөр юуг хамардаг вэ</span>
        <select
          className={field}
          value={serviceWindow?.kind ?? ""}
          onChange={(event) => selectKind(event.target.value)}
        >
          {serviceWindowChoices(frequency).map((choice) => (
            <option key={choice.kind || "none"} value={choice.kind}>{choice.label}</option>
          ))}
        </select>
      </label>
      {serviceWindow?.kind === "custom" && (
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-sm">
            <span>Эхлэх</span>
            <input
              className={field}
              type="date"
              required
              min="1900-01-01"
              max="9998-12-31"
              value={serviceWindow.start}
              onChange={(event) => changeBound("start", event.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span>Төгсгөл</span>
            <input
              className={field}
              type="date"
              required
              min="1900-01-01"
              max="9998-12-31"
              value={serviceWindow.end}
              onChange={(event) => changeBound("end", event.target.value)}
            />
          </label>
        </div>
      )}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {inverted
          ? "Үйлчилгээний хугацаа дууссаны дараа эхэлнэ."
          : period
            ? `Энэ төлбөр нь ${formatPeriod(period.start, period.end)}.`
            : "Зөвхөн хүлээсэн хугацааг л харуулна."}
      </p>
      <p className="text-xs text-muted-foreground">{serviceWindowHint(serviceWindow, frequency)}</p>
    </fieldset>
  );
}
