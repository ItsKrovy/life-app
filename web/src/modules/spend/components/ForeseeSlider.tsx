import { Slider } from "@/components/ui/slider";
import type { ForeseePoint } from "../lib/stats";

type Props = {
  points: ForeseePoint[];
  value: number;
  onChange: (day: number) => void;
};

export function ForeseeSlider({ points, value, onChange }: Props) {
  const max = points.length;
  const clamped = Math.min(Math.max(1, value), max);
  const point = points.find((item) => item.day === clamped) ?? points[0];

  if (!point || max < 2) return null;

  return (
    <div className="foresee-slider">
      <div className="foresee-slider-label">
        <span>Өдрийг урьдчилан таамаглах</span>
        <strong>{point.day === 1 ? "Өнөөдөр" : point.label}</strong>
      </div>
      <Slider
        min={1}
        max={max}
        step={1}
        value={[clamped]}
        onValueChange={(value) => {
          const next = value[0];
          if (typeof next === "number") onChange(next);
        }}
        aria-label="Өдрийг урьдчилан таамаглах"
      />
    </div>
  );
}
