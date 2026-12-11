import { useState } from "react";
import { History } from "lucide-react";
import { format, parseISO } from "date-fns";
import type { BalanceComparison } from "../lib/balance-comparison";
import { formatMoney, pluralDays } from "../lib/format";

export function BalanceComparisonCard({
  comparison,
  currency,
}: {
  comparison: BalanceComparison;
  currency: string;
}) {
  const [mode, setMode] = useState<"month" | "cycle">("month");
  const point =
    mode === "month"
      ? comparison.sameDateLastMonth
      : comparison.previousCycleDay;
  const date = point.date ? format(parseISO(point.date), "yyyy.MM.dd") : null;
  const current = comparison.currentBalance;
  const balance = point.balance;
  const gap = point.gap;
  const reported = point.source === "bank";
  const unavailable =
    point.status === "no_active_cycle"
      ? "Өнөөнийг өөрийн түүхтэй харьцуулах тэнцлийн цикл эхлүүлнэ үү."
      : point.status === "shorter_cycle"
        ? `Өмнөх цикл өдөр болохоос өмнө дууссан ${point.cycleDay}. харьцуулахад тохирох дугуйны өдөр байхгүй.`
        : point.status === "before_reset"
          ? "Энэ өдөр бол төлөвлөлтийн цонхны дахин тохируулгын өмнөх өдөр юм. Түүний тэнцвэрт байдал хадгалагдаагүй."
          : mode === "cycle"
            ? "No balance history for the matching day of a previous cycle yet."
            : `No recorded bank balance for ${date} yet.`;

  return (
    <section
      className="balance-comparison-card"
      aria-label="Өмнөх үлдэгдлийн харьцуулалт"
    >
      <div className="balance-comparison-header">
        <h2>
          <History size={18} aria-hidden="true" /> Өмнөх үлдэгдлийн харьцуулалт
        </h2>
        <div
          className="balance-comparison-controls"
          role="group"
          aria-label="Тогтвортой байдлыг харьцуулах"
        >
          <button
            type="button"
            aria-pressed={mode === "month"}
            onClick={() => setMode("month")}
          >
            Өнгөрсөн сарын ижил өдөр
          </button>
          <button
            type="button"
            aria-pressed={mode === "cycle"}
            onClick={() => setMode("cycle")}
          >
            Өнгөрсөн өдрийн сүүлийн цикл
          </button>
        </div>
      </div>
      <div aria-live="polite">
        {point.monthEndAdjusted && (
          <p className="balance-comparison-note">
            Өнгөрсөн сард өдөр байгаагүй {parseISO(comparison.today).getDate()};
            сүүлийн өдрийг нь ашиглаж байна.
          </p>
        )}
        {mode === "cycle" && point.cycleStart && point.cycleEnd && (
          <p className="balance-comparison-note">
            Дугуйны өдөр {point.cycleDay} ·{" "}
            {format(parseISO(point.cycleStart), "yyyy.MM.dd")} –{" "}
            {format(parseISO(point.cycleEnd), "yyyy.MM.dd")}
          </p>
        )}
        {point.status === "available" &&
        balance !== null &&
        gap !== null &&
        current !== null ? (
          <>
            <p className="balance-comparison-fact">
              {reported
                ? "Таны хамгийн сүүлд оруулсан банкны дансны үлдэгдэл"
                : "Тооцоолсон үлдэгдэл"}{" "}
              <strong>
                {formatMoney(balance, currency, { precise: reported })}
              </strong>{" "}
              байсан ({date}).
              {!reported && (
                <>
                  {" "}
                  Одоогийн тооцоолсон үлдэгдэл{" "}
                  <strong>{formatMoney(current, currency)}</strong> бөгөөд{" "}
                  {gap > 0
                    ? "тухайн үеийнхээс бага"
                    : gap < 0
                      ? "тухайн үеийнхээс их"
                      : "тухайн үеийнхтэй ижил"}{" "}
                  байна.
                </>
              )}
            </p>
            {point.observedOn && point.observedOn !== point.date && (
              <p className="balance-comparison-note">
                Тэр өдрөөс өмнөх сүүлийн банк SMS:{" "}
                {format(parseISO(point.observedOn), "yyyy.MM.dd")}.
              </p>
            )}
            {gap !== 0 && (
              <p className="balance-comparison-difference">
                {formatMoney(Math.abs(gap), currency, { precise: reported })}{" "}
                {gap > 0 ? "бага" : "илүү"}{" "}
                {reported ? "сүүлийн тайланд" : "өнөөдөр"}.
              </p>
            )}
            {reported && gap === 0 && (
              <p className="balance-comparison-difference">
                Хамгийн сүүлийн тайлан нь энэ тэнцвэртэй нийцдэг.
              </p>
            )}
            {gap > 0 && point.zeroSpendDays !== null && (
              <p>
                Энэ зөрүү ойролцоогоор тэнцүү{" "}
                <strong>
                  {pluralDays(point.zeroSpendDays)} нөлөөний зардал
                </strong>{" "}
                таны одоогийн үед {formatMoney(comparison.dailyPlan, currency)}/
                өдөр тутмын төлөвлөгөө.
                {point.exceedsCycle
                  ? ` Энэ нь ${pluralDays(comparison.fullDaysLeft)} энэ мөчлөгийн бүрэн үлдсэн.`
                  : ""}{" "}
                Цаасан мөнгө зарцуулах өдрүүд нь бэлэн мөнгийг хадгалдаг; тэд
                одоогийн тэнцлийг чинь нэмэгдүүлэхгүй.
              </p>
            )}
            {gap > 0 && point.zeroSpendDays === null && (
              <p>
                Зарлагагүй байх тооцоо гаргахын тулд өдрийн төсөв тэгээс их байх
                ёстой.
              </p>
            )}
          </>
        ) : (
          <p>{unavailable}</p>
        )}
      </div>
    </section>
  );
}
