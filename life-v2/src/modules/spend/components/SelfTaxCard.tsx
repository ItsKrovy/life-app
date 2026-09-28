import { Zap } from "lucide-react";
import { useClearSelfTax, usePaySelfTax } from "../hooks/useFinance";
import { formatMoney, formatShortAmount } from "../lib/format";

interface SelfTaxCardProps {
  accrued: number;
  rate: number;
  currency?: string;
  showMarkSent?: boolean;
}

export function SelfTaxCard({
  accrued,
  rate,
  currency = "MNT",
  showMarkSent = true,
}: SelfTaxCardProps) {
  const pay = usePaySelfTax();
  const clear = useClearSelfTax();
  if (accrued <= 0) return null;

  const short = formatShortAmount(accrued);
  const pending = pay.isPending || clear.isPending;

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
      <div className="btn-row self-tax-actions">
        {showMarkSent && (
          <button
            type="button"
            className="btn primary"
            disabled={pending}
            onClick={() => {
              if (
                confirm(
                  `Log ${formatMoney(accrued, currency)} as sent to savings and start the pot over?`,
                )
              ) {
                void pay.mutateAsync();
              }
            }}
          >
            {pay.isPending ? "Saving…" : `Mark ${short} sent`}
          </button>
        )}
        <button
          type="button"
          className="btn ghost"
          disabled={pending}
          onClick={() => {
            if (
              confirm(
                `Clear ${formatMoney(accrued, currency)} of self-tax without logging a payment? The pot goes to 0.`,
              )
            ) {
              void clear.mutateAsync();
            }
          }}
        >
          {clear.isPending ? "Clearing…" : "Zero the pot"}
        </button>
      </div>
    </section>
  );
}
