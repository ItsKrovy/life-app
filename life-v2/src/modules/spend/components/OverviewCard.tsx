import { Eye, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export type OverviewMetric = {
  label: string;
  value: string;
  detail: string;
  icon: LucideIcon;
  tone?: "default" | "good" | "warn" | "bad";
};

type Props = {
  metrics: OverviewMetric[];
  action?: ReactNode;
  notice?: ReactNode;
  forecast?: boolean;
};

export function OverviewCard({ metrics, action, notice, forecast }: Props) {
  return (
    <section
      className={`overview-card${forecast ? " forecast" : ""}`}
      aria-labelledby="spend-overview-title"
    >
      <div className="overview-card-head">
        <div className="overview-card-heading">
          <div className="overview-card-icon" aria-hidden="true">
            <Eye size={18} />
          </div>
          <div>
            <p className="eyebrow">At a glance</p>
            <h2 id="spend-overview-title">The everyday numbers</h2>
          </div>
        </div>
        {action}
      </div>

      <div className="overview-metrics">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          const description = `${metric.label}: ${metric.value}. ${metric.detail}`;

          return (
            <div
              key={metric.label}
              className={`overview-metric tone-${metric.tone ?? "default"}`}
              tabIndex={0}
              aria-label={description}
            >
              <Icon size={17} aria-hidden="true" />
              <span className="v2-overview-label">{metric.label}</span>
              <strong>{metric.value}</strong>
              <span className="overview-tooltip" role="tooltip">
                <b>
                  {metric.label} · {metric.value}
                </b>
                {metric.detail}
              </span>
            </div>
          );
        })}
      </div>

      {notice && <div className="overview-notice">{notice}</div>}
    </section>
  );
}
