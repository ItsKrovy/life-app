import { ArrowUpRight, ArrowDownRight, Wallet } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { formatMoney, pluralDays } from "../lib/format";

type Props = {
  bankBalance?: { amount: number; observedOn: string };
  remaining: number | null;
  spent: number;
  total: number;
  daysLeft: number;
  today: number;
  dailyLimit: number;
  safe: number | null;
  currency: string;
  forecast: boolean;
  cashDeficit?: number;
};
export function BalanceHero({
  bankBalance,
  remaining,
  spent,
  total,
  daysLeft,
  today,
  dailyLimit,
  safe,
  currency,
  forecast,
  cashDeficit = 0,
}: Props) {
  const used =
    total > 0 ? Math.min(100, Math.max(0, (spent / total) * 100)) : 0;
  const cashShort = forecast && cashDeficit > 0;
  const over = cashShort || (dailyLimit > 0 && today > dailyLimit);
  const limitFrom = forecast ? "Өдрийн хязгаараас" : "Өнөөдрийн хязгаараас";
  const title = forecast
    ? "Цувралын төсөвт үлдсэн төлөвлөгөө"
    : bankBalance
      ? "Хамгийн сүүлд мэдээлсэн банкны үлдэгдэл"
      : "Цувралын төсөв үлдсэн";
  return (
    <div className="v2-balance-grid">
      <section className="v2-balance-hero" aria-label={title}>
        <div className="v2-hero-top">
          <span>
            <Wallet size={17} aria-hidden="true" />
            {title}
          </span>
          {remaining !== null && (
            <span className="v2-window-pill">
              {pluralDays(daysLeft)} үлдсэн
            </span>
          )}
        </div>
        <div className="v2-balance-value">
          {bankBalance
            ? formatMoney(bankBalance.amount, currency, { precise: true })
            : remaining === null
              ? "—"
              : formatMoney(remaining, currency)}
        </div>
        {!forecast && (
          <p className="v2-balance-source">
            {bankBalance ? (
              <>
                Банкны SMS ·{" "}
                <time dateTime={bankBalance.observedOn}>
                  {format(parseISO(bankBalance.observedOn), "yyyy.MM.dd")}
                </time>
              </>
            ) : (
              "Банкийн үлдэгдэл одоогоор мэдэгдээгүй байна."
            )}
          </p>
        )}
        {remaining !== null && (
          <div className="v2-balance-progress">
            <div>
              <span>{formatMoney(spent, currency)} -г үрсэн</span>
              {total > 0 && (
                <span>Төсвийн {Math.round(used)}%-ийг ашигласан</span>
              )}
            </div>
            {total > 0 && (
              <div className="v2-progress-track" aria-hidden="true">
                <div style={{ width: `${used}%` }} />
              </div>
            )}
          </div>
        )}
        <div className="v2-hero-bottom">
          <Link
            to="/$module/$"
            params={{ module: "spend", _splat: "settings" }}
          >
            {remaining === null ? "Төсөв тогтооно" : "Төсвийн тохиргоо"}
            <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </section>
      <div className="v2-daily-cards">
        <section className={`v2-daily-card ${over ? "is-over" : ""}`}>
          <div>
            <span className="v2-metric-icon">
              <ArrowUpRight size={19} />
            </span>
            <span>
              {forecast ? "Өдөр тутмын дундаж төлөвлөгөө" : "Өнөөдрийн зарлага"}
            </span>
            <span className={`v2-status-pill ${over ? "critical" : ""}`}>
              {cashShort
                ? "Бэлэн мөнгөний дутагдал"
                : dailyLimit > 0
                  ? over
                    ? "Хязгаарыг давсан"
                    : "Хязгаарлалтын дотор"
                  : "Хязгаарлалт тогтоосонгүй"}
            </span>
          </div>
          <strong>{formatMoney(today, currency)}</strong>
          <p>
            {cashShort
              ? `Мөнгөн мөнгө бол ${formatMoney(cashDeficit, currency)} Ирээдүйн төлөвлөсөн өдрүүдэд санхүүжилт хангалтгүй байна.`
              : dailyLimit > 0
                ? over
                  ? `${limitFrom} ${formatMoney(today - dailyLimit, currency)}-өөр хэтэрсэн.`
                  : `${limitFrom} ${formatMoney(dailyLimit - today, currency)} үлдсэн.`
                : "Таны хурдыг хянахад тохируулалтад өдрийн хязгаар нэмнэ үү."}
          </p>
        </section>
        <section className="v2-daily-card">
          <div>
            <span className="v2-metric-icon positive">
              <ArrowDownRight size={19} />
            </span>
            <span>тэмдэглэгдсэн төлбөрүүдийн дараа зарцуулах боломжтой</span>
          </div>
          <strong>{safe === null ? "—" : formatMoney(safe, currency)}</strong>
          <p>
            {safe === null &&
              "Таны бэлэн төсвийг харахын тулд тэнцвэрээ тохируул."}
          </p>
        </section>
      </div>
    </div>
  );
}
