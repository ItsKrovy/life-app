import { useMemo, useState } from "react";
import { Slider } from "@/components/ui/slider";
import { formatMoney } from "../lib/format";
import type { ForeseePoint } from "../lib/stats";

type Props = {
  points: ForeseePoint[];
  dailyLimit: number;
  currency: string;
};

export function ForeseeSlider({ points, dailyLimit, currency }: Props) {
  const max = points.length;
  const [day, setDay] = useState(Math.min(2, max) || 1);
  const clamped = Math.min(Math.max(1, day), max);
  const point = useMemo(
    () => points.find((p) => p.day === clamped) ?? points[0],
    [points, clamped],
  );

  if (!point || max < 2) return null;

  const over =
    dailyLimit > 0 ? point.averageDaily - dailyLimit : point.averageDaily;
  const underLimit = dailyLimit > 0 && point.underLimit;

  return (
    <section className="card foresee-card">
      <div className="foresee-head">
        <div>
          <p className="eyebrow">Foresee days</p>
          <h2>
            Day {point.day}
            <span className="foresee-date"> · {point.label}</span>
          </h2>
        </div>
        <p className="muted foresee-range">
          Today → {points[max - 1]?.label}
        </p>
      </div>
      <Slider
        min={1}
        max={max}
        step={1}
        value={[clamped]}
        onValueChange={(value) => {
          const next = value[0];
          if (typeof next === "number") setDay(next);
        }}
        aria-label="Foresee day"
      />
      <div className="foresee-metrics">
        <div>
          <span className="muted">Avg if idle</span>
          <strong className={underLimit ? "text-good" : "text-bad"}>
            {formatMoney(point.averageDaily, currency)}/day
          </strong>
        </div>
        <div>
          <span className="muted">
            {dailyLimit > 0
              ? underLimit
                ? "Under limit"
                : "Over limit"
              : "Today spread"}
          </span>
          <strong>
            {dailyLimit > 0
              ? `${over > 0 ? "+" : ""}${formatMoney(over, currency)}`
              : formatMoney(point.averageDaily, currency)}
          </strong>
        </div>
        <div>
          <span className="muted">Leftover by then</span>
          <strong>{formatMoney(point.leftover, currency)}</strong>
        </div>
        <div>
          <span className="muted">Survive on from then</span>
          <strong>{formatMoney(point.dailySurvival, currency)}/day</strong>
        </div>
      </div>
      <p className="muted foresee-hint">
        If you spend ₮0 after today,{" "}
        {formatMoney(points[0]?.averageDaily ?? 0, currency)}/day averages down
        across {point.averagedOver} day{point.averagedOver === 1 ? "" : "s"}
        {point.averagedOver > point.day
          ? " (including days already spent)."
          : "."}{" "}
        Remaining cash stays {formatMoney(point.remaining, currency)} ·{" "}
        {point.daysLeft} day{point.daysLeft === 1 ? "" : "s"} left from{" "}
        {point.label}.
      </p>
    </section>
  );
}
