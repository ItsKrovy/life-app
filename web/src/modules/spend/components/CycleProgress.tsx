import { formatMoney } from "../lib/format";
import type { SurvivalSnapshot } from "../lib/revenue";

export function CycleProgress({
  usage, remaining, currency,
}: Pick<SurvivalSnapshot, "usage" | "remaining"> & { currency: string }) {
  if (!usage) return null;
  const money = (amount: number) => formatMoney(amount, currency, { precise: true });
  return (
    <div className="v2-balance-progress">
      <div className="v2-progress-details">
        <strong>Ашигласан {money(usage.used)} / {money(usage.total)}</strong>
        {usage.percent !== null && <strong>Төсвийн {usage.percent}%-ийг ашигласан</strong>}
      </div>
      {usage.percent !== null && (
        <div className="v2-progress-track" role="progressbar" aria-label="Төсвийн ашиглалт"
          aria-valuenow={usage.percent}>
          <div style={{ width: `${usage.percent}%` }} />
        </div>
      )}
      <div className="v2-progress-details">
        <span>Зарцуулсан {money(usage.spent)}</span>
        {usage.loanPayments > 0 && <span>Зээлийн төлөлт {money(usage.loanPayments)}</span>}
        {usage.savings > 0 && <span>Хуримтлал {money(usage.savings)}</span>}
        {usage.bills > 0 && <span>Төлбөр {money(usage.bills)}</span>}
      </div>
      <div className="v2-progress-details">
        <span>Төсвийн үлдэгдэл {money(remaining)}</span>
      </div>
    </div>
  );
}
