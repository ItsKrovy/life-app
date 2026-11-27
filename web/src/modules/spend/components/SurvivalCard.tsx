import clsx from "clsx";
import { Link } from "@tanstack/react-router";
import { format } from "date-fns";
import { CalendarClock, Coins, Hourglass, Wallet } from "lucide-react";
import { useState, type ReactNode } from "react";
import { formatMoney, pluralDays } from "../lib/format";
import { type SurvivalSnapshot } from "../lib/revenue";
import { Collapsible } from "./Collapsible";
import { DailyDefaultForm, RevenueForm } from "./RevenueForm";
import { StatChip } from "./StatGrid";

interface SurvivalCardProps {
  survival: SurvivalSnapshot;
  currency?: string;
  showForm?: boolean;
  onResetWindow?: () => void;
}

type SetupPick = "balance" | "daily_default" | null;

const OPEN_STORAGE_KEY = "survival-card-open";

function SurvivalShell({
  className,
  chips,
  children,
}: {
  className?: string;
  chips?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Collapsible
      storageKey={OPEN_STORAGE_KEY}
      className={clsx("survival-card", className)}
      header={
        <div className="stat-grid-summary">
          <span className="stat-grid-summary-label">Амьд үлдэх</span>
          {chips && <div className="stat-grid-summary-detail">{chips}</div>}
        </div>
      }
    >
      {children}
    </Collapsible>
  );
}

export function SurvivalCard({
  survival,
  currency = "MNT",
  showForm = true,
  onResetWindow,
}: SurvivalCardProps) {
  const [setupPick, setSetupPick] = useState<SetupPick>(null);

  if (survival.status === "awaiting_balance") {
    return (
      <SurvivalShell
        className="awaiting"
        chips={
          <>
            <StatChip label="Төлөв" value="Ended" />
            {survival.endDate && (
              <StatChip
                label="Дөрөвдүгээр сард дууссан"
                value={format(survival.endDate, "M-'р' 'сарын' d")}
              />
            )}
          </>
        }
      >
        <div className="survival-head">
          <div className="pace-banner-icon">
            <Hourglass size={22} />
          </div>
          <div>
            <h3>Дуусах огноо өнгөрсөн</h3>
            <p className="muted">
              Дууссан
              {survival.endDate && (
                <>
                  {" "}
                  <strong>{format(survival.endDate, "M-'р' 'сарын' d")}</strong>
                </>
              )}
              . Шинэ өнөөгийн тэнцвэрт байдал болон төгсгөлийн өдрийг тохируулна - энэ нь сүүлийн мөчлөгийг архивчилж, дахин эхэлнэ.
            </p>
          </div>
        </div>
        {showForm && (
          <div className="survival-form-wrap">
            <RevenueForm currency={currency} compact />
          </div>
        )}
      </SurvivalShell>
    );
  }

  if (survival.status === "no_setup") {
    return (
      <SurvivalShell
        className="setup"
        chips={<StatChip label="Төлөв" value="Not set" />}
      >
        <div className="survival-head">
          <div className="pace-banner-icon">
            <Wallet size={22} />
          </div>
          <div>
            <h3>Та төсвийг хэрхэн гаргахыг хүсч байна уу?</h3>
            <p className="muted">
              <strong>Одоогийн үлдэгдэл</strong> + төгсгөлийн өдөр эсвэл{" "}
              <strong>өдөр тутмын дутуу хэмжээ</strong>.
            </p>
          </div>
        </div>
        {showForm && (
          <div className="survival-form-wrap">
            <div
              className="setup-choice"
              role="group"
              aria-label="Төсвийн бүрдүүлэлт"
            >
              <button
                type="button"
                className={clsx(
                  "setup-choice-btn",
                  setupPick === "balance" && "active",
                )}
                onClick={() => setSetupPick("balance")}
              >
                <strong>Одоогийн үлдэгдэл</strong>
                <span>Таны хэр их мөнгө + төгсөх хугацаа</span>
              </button>
              <button
                type="button"
                className={clsx(
                  "setup-choice-btn",
                  setupPick === "daily_default" && "active",
                )}
                onClick={() => setSetupPick("daily_default")}
              >
                <strong>Өдөр тутмын дутуу хэмжээ</strong>
                <span>Өдөрт хатуу хязгаарлалт, сав байхгүй</span>
              </button>
            </div>
            {setupPick === "balance" && (
              <RevenueForm currency={currency} compact />
            )}
            {setupPick === "daily_default" && (
              <DailyDefaultForm currency={currency} compact />
            )}
          </div>
        )}
      </SurvivalShell>
    );
  }

  if (survival.status === "daily_only") {
    return (
      <SurvivalShell
        className="setup"
        chips={<StatChip label="Режим" value="Daily amount" />}
      >
        <div className="survival-head">
          <div className="pace-banner-icon">
            <Coins size={22} />
          </div>
          <div>
            <h3>Өдөр тутмын дутуу хэмжээ</h3>
            <p className="muted">Зөвхөн өдрийн хязгаарлалт.</p>
          </div>
        </div>
        {showForm && (
          <div className="survival-form-wrap">
            <div
              className="setup-choice"
              role="group"
              aria-label="Шилжүүлэгч тохиргоо"
            >
              <button
                type="button"
                className={clsx(
                  "setup-choice-btn",
                  setupPick === "balance" && "active",
                )}
                onClick={() => setSetupPick("balance")}
              >
                <strong>Одоогийн тэнцвэрт шилжүүлнэ</strong>
                <span>Таны байгаа зүйл болон төгсгөлийн өдрийг оруулна уу</span>
              </button>
              <button
                type="button"
                className={clsx(
                  "setup-choice-btn",
                  setupPick === "daily_default" && "active",
                )}
                onClick={() => setSetupPick("daily_default")}
              >
                <strong>Өдөр тутмын хэмжээг өөрчлөх</strong>
                <span>Урьдчилсан хязгаарыг шинэчлэх</span>
              </button>
            </div>
            {setupPick === "balance" && (
              <RevenueForm currency={currency} compact />
            )}
            {setupPick === "daily_default" && (
              <DailyDefaultForm currency={currency} compact />
            )}
          </div>
        )}
      </SurvivalShell>
    );
  }

  return (
    <ActiveSurvivalCard
      survival={survival}
      currency={currency}
      onResetWindow={onResetWindow}
    />
  );
}

function ActiveSurvivalCard({
  survival,
  currency,
  onResetWindow,
}: {
  survival: SurvivalSnapshot;
  currency: string;
  onResetWindow?: () => void;
}) {
  const pot = survival.spendable;
  const broke = survival.remaining <= 0;
  const tight =
    !broke && survival.dailySurvival < survival.baselineDaily * 0.75;
  const tone = broke ? "bad" : tight ? "warn" : "good";

  return (
    <SurvivalShell
      className={clsx("active", `tone-${tone}`)}
      chips={
        <>
          <StatChip
            label="Өдөрт зарцуулж болох дүн"
            value={
              broke
                ? "Depleted"
                : `${formatMoney(Math.max(0, survival.dailySurvival), currency)}/day`
            }
            className={broke ? "text-bad" : undefined}
          />
          <StatChip
            label="Үлдэгдэл"
            value={formatMoney(survival.remaining, currency)}
            className={broke ? "text-bad" : undefined}
          />
          <StatChip
            label="Зарцуулсан"
            value={formatMoney(survival.spentThisCycle, currency)}
          />
          <StatChip
            label={
              survival.endDate
                ? `Хэсэг хүртэл ${format(survival.endDate, "M-'р' 'сарын' d")}`
                : "Үлдсэн хоног"
            }
            value={pluralDays(survival.daysLeft)}
          />
          {survival.paydayKeep > 0 && (
            <StatChip
              label="Төлбөрийн өдөр хадгалах"
              value={formatMoney(survival.paydayKeep, currency)}
            />
          )}
        </>
      }
    >
      <div className="survival-head">
        <div className="pace-banner-icon">
          <CalendarClock size={22} />
        </div>
        <div>
          <h3>
            {broke
              ? "Үнийн үлдэгдэл дууссан"
              : `Ядаж ${formatMoney(Math.max(0, survival.dailySurvival), currency)}/өдөр амьд үлдэх`}
          </h3>
          <p className="muted">
            {broke ? (
              <>
                Та зарцуулсан{" "}
                {formatMoney(survival.spentThisCycle, currency)} нь{" "}
                {formatMoney(pot, currency)}
                {survival.saveThisMonth || survival.paydayKeep > 0
                  ? " зарцуулах боломжтой"
                  : ""}
                {survival.endDate && (
                  <> — дуусах огноо {format(survival.endDate, "M-'р' 'сарын' d")}</>
                )}
                .
              </>
            ) : (
              <>
                {formatMoney(survival.remaining, currency)} зүүн талд{" "}
                {formatMoney(pot, currency)}
                {survival.saveThisMonth || survival.paydayKeep > 0
                  ? " зарцуулах боломжтой"
                  : ""} ·{" "}
                {pluralDays(survival.daysLeft)} хүртэл{" "}
                {survival.endDate
                  ? format(survival.endDate, "M-'р' 'сарын' d")
                  : "эцсийн өдөр"}
              </>
            )}
          </p>
        </div>
      </div>

      <div className="survival-metrics">
        <div>
          <span className="muted">Үлдэгдэл</span>
          <strong className={clsx(broke && "text-bad")}>
            {formatMoney(survival.remaining, currency)}
          </strong>
        </div>
        <div>
          <span className="muted">Энэ цонхыг зарцуулсан</span>
          <strong>{formatMoney(survival.spentThisCycle, currency)}</strong>
        </div>
        <div>
          <span className="muted">Үндсэн түвшин (түвшинээр хуваагдсан)</span>
          <strong>{formatMoney(survival.baselineDaily, currency)}/day</strong>
        </div>
        <div>
          <span className="muted">Үлдсэн хоног</span>
          <strong>{survival.daysLeft}</strong>
        </div>
      </div>

      {survival.saveThisMonth && (
        <p className="muted survival-save-note">
          Санах {survival.savePercent}%
          {survival.savingsReserved > 0
            ? ` (${formatMoney(survival.savingsReserved, currency)})`
            : ""}{" "}
          энэ цикл. Та тохируулалтад шинэ цикл эхлэхдээ үүнийг өөрчлөх болно.
        </p>
      )}
      {survival.paydayKeep > 0 && (
        <p className="muted survival-save-note">
          Төлбөрийн өдөр хадгалах {formatMoney(survival.paydayKeep, currency)} — - эцсийн өдөрт бүртгэл дээр хэвээр байгаа, үлдэгдэл болон нөхөн сэргээх математикээс хасагдсан.
        </p>
      )}

      <div className="progress-track survival-track">
        <div
          className={clsx("progress-fill", `tone-${tone}`)}
          style={{
            width: `${Math.min(
              100,
              pot > 0 ? (survival.spentThisCycle / pot) * 100 : 0,
            )}%`,
          }}
        />
      </div>
      <div className="budget-meta">
        <span>
          {pot > 0
            ? `${((survival.spentThisCycle / pot) * 100).toFixed(0)}% · Нийт ${survival.saveThisMonth || survival.paydayKeep > 0 ? "зарцуулах боломжтой " : ""}ашигласан тэнцвэр`
            : "—"}
        </span>
        {survival.cycleStart && (
          <span>
            Зарлага тооцож эхэлсэн огноо {format(survival.cycleStart, "M-'р' 'сарын' d")}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {currency === "MNT" && (
          <Link to="/$module/$" params={{ module: "ai", _splat: "savings" }} className="btn secondary">
            Энэ мөчлөгийн хэмнэлтийг төлөвлө
          </Link>
        )}
        {onResetWindow && (
          <button type="button" className="btn secondary" onClick={onResetWindow}>
            үлдсэнээс сэргээх
          </button>
        )}
      </div>
    </SurvivalShell>
  );
}
