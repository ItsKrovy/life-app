import { Link } from "@tanstack/react-router";
import { CalendarClock, ChevronRight } from "lucide-react";
import type { CSSProperties } from "react";
import { formatMoney } from "@/modules/spend/lib/format";
import { estimateLabel } from "./lib/calc";
import { formatPeriod } from "./lib/period";
import { formatRefillTime } from "./lib/hourly";
import { AUTO_COVER_HORIZON_DAYS, type BillAdvice } from "./lib/advice";

export function dueText(days: number) {
  if (days < 0) return `Хугацаа ${-days} хоног хэтэрсэн`;
  if (days === 0) return "Өнөөдөр төлнө";
  if (days === 1) return "Маргааш төлнө";
  return `${days} хоногийн дараа төлнө`;
}

export function billCoveragePercent(amount: number, allocated: number | null) {
  if (allocated === null || !Number.isFinite(amount) || !Number.isFinite(allocated)) return null;
  if (amount <= 0) return 100;
  return Math.min(100, Math.max(0, allocated / amount * 100));
}

type CoverageStyle = CSSProperties & {
  "--bill-coverage-width": string;
  "--bill-coverage-color": string;
};

function coverageStyle(percent: number | null): CoverageStyle | undefined {
  if (percent === null) return undefined;
  // Move continuously from red through amber to green as funding increases.
  const hue = Math.round(percent * 1.2);
  return {
    "--bill-coverage-width": `${percent}%`,
    "--bill-coverage-color": `hsl(${hue} 68% 45%)`,
  };
}

export function billGuidance(advice: BillAdvice) {
  const first = advice.marked[0];
  const fundShort = advice.reservedFund.shortfall ?? 0;
  const required = advice.reservedFund.required;
  if (!first) {
    if (advice.reservedFund.status === "no_cycle") {
      return "Үлдэгдлээс зайлшгүй төлбөрийн мөнгө нөөцлөхийн тулд төсвийн мөчлөг эхлүүлнэ үү.";
    }
    if (advice.reservedFund.status === "incomplete") {
      return "Зарим зайлшгүй төлбөрийн дүнг тооцоолоогүй тул нөөцийн тооцоо дутуу байна.";
    }
    if (fundShort > 0 && required != null) {
      return `Зайлшгүй төлбөрт ${formatMoney(required, "MNT")} нөөцлөх шаардлагатай. ${formatMoney(fundShort, "MNT")} дутуу байна. Бусад төлбөр байхгүй.`;
    }
    if ((required ?? 0) > 0) {
      return "Зайлшгүй төлбөрийн мөнгийг нөөцөлсөн. Тэмдэглэсэн бусад төлбөрийг энд харуулна.";
    }
    return "Энэ мөчлөгт төлөх төлбөр алга.";
  }
  if (fundShort > 0 && (advice.shortfall ?? 0) === 0 && required != null) {
    return `Зайлшгүй төлбөрт ${formatMoney(required, "MNT")} нөөцлөх шаардлагатай. ${formatMoney(fundShort, "MNT")} дутуу байна.`;
  }
  const due = first.estimatedAt ? `Дараагийн төлбөрийн хугацаа · ${formatRefillTime(first.estimatedAt)}` : dueText(first.daysUntil);
  if (advice.shortfall === null || advice.marked.some((bill) => bill.coverage === "unknown")) return `${due}. Төлбөрт хүрэлцэх эсэхийг тооцохын тулд төгрөгийн үлдэгдэл, валютын ханшаа шинэчилнэ үү.`;
  if (advice.shortfall === 0 && advice.spendableAfterBills === 0) return `${due}. Төлбөрт яг хүрэлцэнэ. Төлсний дараа зарцуулж болох дүн ${formatMoney(0, "MNT")}.`;
  if (advice.shortfall === 0) return `${due}. Төлбөрийг хасвал ${formatMoney(advice.spendableAfterBills ?? 0, "MNT")} зарцуулж болно.`;
  const unfunded = advice.marked.filter((bill) => (bill.shortfall ?? 0) > 0);
  const missed = unfunded.find((bill) => bill.achievableByDue === false);
  if (missed) return `${missed.name} · ${dueText(missed.daysUntil)}. Нэмэлт зарлага гаргахгүй байсан ч өмнөх төлбөрүүдтэй нь хамт хугацаанд нь төлөхөд хүрэлцэхгүй. Нийт ${formatMoney(advice.shortfall ?? 0, "MNT")} дутуу.`;
  if (advice.zeroSpendDays !== null && unfunded.every((bill) => bill.achievableByDue === true)) {
    const target = advice.marked.length === 1 ? "энэ төлбөрийг" : "тэмдэглэсэн бүх төлбөрийг";
    return `${due}. Өдрийн төсөв хэвээр, ${advice.fundingEnd} хүртэл нэмэлт зарлага гаргахгүй гэж үзвэл ${advice.zeroSpendDays} хоног зарлагагүй байхад ${target} хугацаанд нь төлөх боломжтой.`;
  }
  if (advice.dailyPlan !== null) return "Төлбөрт хүрэлцэх эсэхийг тогтоохын тулд мөчлөгийн үлдэгдэл, дуусах огноог оруулна уу. Тооцоонд ирээдүйн орлого ороогүй.";
  return `Тэмдэглэсэн төлбөрүүдэд ${formatMoney(advice.shortfall ?? 0, "MNT")} дутуу. Хэдэн хоног шаардлагатайг тооцохын тулд өдрийн төсөв тогтооно уу.`;
}

export function BillSpendCard({ advice }: { advice: BillAdvice }) {
  const first = advice.marked[0];
  const urgent = advice.marked.some(
    (bill) => bill.daysUntil < 0 || (bill.shortfall ?? 0) > 0 && bill.achievableByDue === false,
  );
  const actionable = advice.marked.some(
    (bill) => (bill.shortfall ?? 0) > 0 && bill.achievableByDue === true,
  );
  const guidance = billGuidance(advice);
  return (
    <section
      className={`v2-bill-card p-5 ${urgent ? "critical" : actionable ? "warning" : ""}`}
      aria-label="Тэмдэглэсэн төлбөрүүд"
      role={urgent ? "alert" : "region"}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-accent text-accent-foreground">
          <CalendarClock className="h-4.5 w-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="life-eyebrow">Нөөцөлсөн сан</p>
          <h2 className="mt-1 font-semibold">{first ? "Тэмдэглэсэн төлбөрүүд" : "Бусад төлбөр байхгүй"}</h2>
        </div>
        <Link to="/$module" params={{ module: "subscriptions" }} className="inline-flex items-center gap-1 text-sm font-medium text-accent-foreground">
          Удирдах <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      {first && (
        <div className="mt-4 space-y-3 border-t border-border pt-4">
          {advice.marked.map((bill) => {
            const covered = billCoveragePercent(bill.amount, bill.allocated);
            const coverageLabel = covered === null ? "Хүрэлцэх эсэх нь тодорхойгүй" : `${Math.round(covered)}% нөөцөлсөн`;
            return (
              <div
                key={bill.occurrenceId}
                className={`v2-bill-coverage ${covered === null ? "unknown" : ""}`}
                style={coverageStyle(covered)}
              >
                <div className="v2-bill-coverage-fill" aria-hidden="true" />
                <div className="relative z-1 flex flex-wrap items-baseline justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{bill.name}</p>
                    <p className="text-xs text-muted-foreground">{bill.estimatedAt
                      ? `Дараагийн төлбөрийн хугацаа · ${formatRefillTime(bill.estimatedAt)}`
                      : `${dueText(bill.daysUntil)}${bill.inReservedFund ? " · зайлшгүй, мөнгийг нөөцөлсөн" : bill.essential ? " · зайлшгүй, энэ мөчлөгийн нөөцөд ороогүй" : " · зарлагын хязгаарт тооцно"}`}</p>
                    {bill.periodStart && bill.periodEnd && (
                      <p className="text-xs text-muted-foreground">Үйлчилгээний хугацаа {formatPeriod(bill.periodStart, bill.periodEnd)}</p>
                    )}
                    <span className="sr-only">{coverageLabel}</span>
                  </div>
                  <p className="font-mono font-semibold tabular-nums">{estimateLabel(bill.amount)}</p>
                </div>
              </div>
            );
          })}
          <p className="text-sm text-foreground">{guidance}</p>
          {advice.markedCount > 1 && <p className="text-xs text-muted-foreground">Төлөх нийт дүн: {advice.markedTotal === null ? "байхгүй" : formatMoney(advice.markedTotal, "MNT")}.</p>}
        </div>
      )}
      {!first && <p className="mt-3 text-sm text-muted-foreground">{guidance}</p>}
      {advice.reservedFund.required != null && (
        <p className="mt-3 text-xs text-muted-foreground">
          Нөөцөлсөн сан: {formatMoney(advice.reservedFund.required, "MNT")} нөөцлөх шаардлагатай{advice.reservedFund.funded === null
            ? " · нөөцөлсөн дүн тодорхойгүй."
            : ` · ${formatMoney(advice.reservedFund.funded, "MNT")} үлдэгдлээс нөөцөлсөн${(advice.reservedFund.drawn ?? 0) > 0 ? ` · ${formatMoney(advice.reservedFund.drawn ?? 0, "MNT")} сангаас татсан` : ""} · ${formatMoney(advice.reservedFund.shortfall ?? 0, "MNT")} дутуу.`}
        </p>
      )}
      <p className="mt-3 text-xs text-muted-foreground">Нөөцөлсөн сангаас татсан дүнг өдрийн зарлагын хязгаарт тооцохгүй. Hourly төлбөрийн нөхөлтийг зөвхөн урьдчилсан тооцоонд ашиглана.</p>
    </section>
  );
}
