import { Zap } from "lucide-react";
import { formatMoney, formatShortAmount } from "../lib/format";

interface SelfTaxCardProps {
  accrued: number;
  rate: number;
  currency?: string;
}

export function SelfTaxCard({
  accrued,
  rate,
  currency = "MNT",
}: SelfTaxCardProps) {
  if (accrued <= 0) return null;

  const short = formatShortAmount(accrued);

  return (
    <section className="card self-tax-card">
      <div className="self-tax-head">
        <div className="pace-banner-icon">
          <Zap size={22} />
        </div>
        <div>
          <p className="eyebrow">Self-tax</p>
          <h2>{short} toward your future</h2>
          <p className="muted">
            {rate}% · {formatMoney(accrued, currency)} to send
          </p>
        </div>
      </div>
      <p className="muted">
        Builds up for your next cycle. Record the amount you sent in the monthly self-tax reminder to clear it.
      </p>
    </section>
  );
}
