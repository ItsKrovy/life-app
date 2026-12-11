import clsx from "clsx";
import {
  AlertTriangle,
  CheckCircle2,
  HeartPulse,
  PauseCircle,
  Target,
} from "lucide-react";
import type { ReactNode } from "react";
import { formatMoney, pluralDays } from "../lib/format";
import type { PaceSnapshot, SpendBuffer } from "../lib/stats";
import { recoverySnapshot, unusedDaysCoverToday } from "../lib/stats";

interface PaceBannerProps {
  todaySpend: number;
  dailyLimit: number;
  pace: PaceSnapshot;
  currency?: string;
  /** Unused planned spend in the current month / balance window. */
  buffer?: SpendBuffer | null;
  /** When the end date passed and no new balance is set — skip overspend warnings. */
  muteWarnings?: boolean;
  /** No survive-on budget configured yet. */
  needsSetup?: boolean;
  /** Inclusive days remaining in an active balance window. */
  daysLeft?: number;
  /** Restart leftover / recovery / survive-on budget from remaining cash. */
  onResetWindow?: () => void;
}

type PaceTone = "neutral" | "good" | "warn" | "bad";

function resolvePace(props: {
  todaySpend: number;
  dailyLimit: number;
  pace: PaceSnapshot;
  currency: string;
  buffer: SpendBuffer | null;
  muteWarnings: boolean;
  needsSetup: boolean;
  daysLeft?: number;
}): { tone: PaceTone; icon: ReactNode; title: ReactNode; sub: ReactNode } {
  const {
    todaySpend,
    dailyLimit,
    pace,
    currency,
    buffer,
    muteWarnings,
    needsSetup,
    daysLeft,
  } = props;

  if (needsSetup) {
    return {
      tone: "neutral",
      icon: <Target size={22} />,
      title: "Өдрийн төсөв тохируулаагүй байна",
      sub: "Дансны үлдэгдэл болон төсвийн дуусах хугацааг оруулах эсвэл өдрийн төсвөө шууд тохируулаарай.",
    };
  }

  if (muteWarnings) {
    return {
      tone: "neutral",
      icon: <PauseCircle size={22} />,
      title: "Төсвийн анхааруулгыг түр зогсоосон",
      sub: "Төсвийн хугацаа дууссан байна. Дансны үлдэгдэл болон дуусах хугацааг шинэчлээрэй.",
    };
  }

  if (dailyLimit <= 0) {
    return {
      tone: "bad",
      icon: <AlertTriangle size={22} />,
      title: "Зарцуулах мөнгө үлдээгүй байна",
      sub: "Дансанд мөнгө нэмэгдэхэд тохиргоо хэсгээс төсвөө шинэчлээрэй.",
    };
  }

  const window = recoverySnapshot(pace, buffer, dailyLimit);
  const windowDays = window.days;
  const windowSpent = window.spent;
  const overallRecover = window.recoveryDays;
  const overToday = todaySpend > dailyLimit;
  const underPace =
    windowDays > 0 && window.dailyPlan > 0 && overallRecover === 0;
  const coveredByUnusedDays = unusedDaysCoverToday(
    todaySpend,
    dailyLimit,
    buffer,
    pace,
  );
  const priorDays = Math.max(0, windowDays - 1);

  if (overToday && coveredByUnusedDays) {
    const leftover = buffer?.amount ?? Math.max(0, pace.allowed - pace.total);
    return {
      tone: "warn",
      icon: <HeartPulse size={22} />,
      title: "Хэтэрсэн зардлыг хуримтлагдсан дүн дааж байна.",
      sub: `Өнөөдрийн ${formatMoney(dailyLimit, currency)}-ийн төсвөөс ${formatMoney(todaySpend - dailyLimit, currency)} илүү зарцуулсан.${priorDays > 0 ? ` Өмнөх ${priorDays} хоногт төсвөөсөө бага зарцуулсан байна.` : ""} Өдрийн дундаж зарлага ${formatMoney(windowDays > 0 ? windowSpent / windowDays : todaySpend, currency)}.${leftover > 0 ? ` Хуримтлагдсан дүнгээс ${formatMoney(leftover, currency)} үлдсэн.` : ""}`,
    };
  }

  if (overallRecover > 0) {
    const cashLimited = overallRecover > window.spendingRecoveryDays;
    return {
      tone: overToday ? "bad" : "warn",
      icon: overToday ? <AlertTriangle size={22} /> : <HeartPulse size={22} />,
      title: (
        <>
          {cashLimited
            ? "Үлдсэн өдрүүдэд төсвөө барихын тулд"
            : `Өдрийн дундаж зарлага ${formatMoney(window.average, currency)} · Төсвийн хэтрэлтийг нөхөхийн тулд`}{" "}
          <strong>{pluralDays(overallRecover)}</strong> зарлага гаргахгүй байх
          шаардлагатай
        </>
      ),
      sub: (
        <>
          {cashLimited
            ? `Үлдсэн өдрүүдэд өдөр бүр ${formatMoney(window.dailyPlan, currency)} зарцуулахад ${formatMoney(window.cashDeficit, currency)} дутуу байна. Энэ тооцоо нь нэмэлт зарлага гарахгүй гэж үзсэн дүн юм. Зарлага гаргахгүй байсан ч дансны үлдэгдэл нэмэгдэхгүй.`
            : `${windowDays} хоногт нийт ${formatMoney(windowSpent, currency)} зарцуулсан нь өдрийн ${formatMoney(window.dailyPlan, currency)}-ийн төсвөөр тооцсон нийт дүнгээс ${formatMoney(window.deficit, currency)} илүү байна. Нэмэлт зарлага гарвал хэтрэлтийг нөхөх хугацаа уртасна.`}
          {daysLeft !== undefined && overallRecover >= daysLeft
            ? " Хэтрэлтийг нөхөхөд төсвийн үлдсэн хугацаа хүрэлцэхгүй."
            : null}
        </>
      ),
    };
  }

  if (underPace) {
    const headroom = window.dailyPlan - window.average;
    return {
      tone: overToday ? "warn" : "good",
      icon: overToday ? <HeartPulse size={22} /> : <CheckCircle2 size={22} />,
      title: `Өдрийн дундаж зарлага: ${formatMoney(window.average, currency)}`,
      sub: `${windowDays} хоногт өдрийн ${formatMoney(window.dailyPlan, currency)}-ийн төсвөөс дунджаар ${formatMoney(headroom, currency)} бага зарцуулсан.${overToday ? ` Харин өнөөдөр төсвөөсөө ${formatMoney(todaySpend - dailyLimit, currency)} илүү зарцуулсан байна.` : ""}`,
    };
  }

  return {
    tone: "neutral",
    icon: <Target size={22} />,
    title: `Өдөрт зарцуулж болох дүн: ${formatMoney(dailyLimit, currency)}`,
    sub: "",
  };
}

export function PaceBanner({
  todaySpend,
  dailyLimit,
  pace,
  currency = "MNT",
  buffer = null,
  muteWarnings = false,
  needsSetup = false,
  daysLeft,
  onResetWindow,
}: PaceBannerProps) {
  const { tone, icon, title, sub } = resolvePace({
    todaySpend,
    dailyLimit,
    pace,
    currency,
    buffer,
    muteWarnings,
    needsSetup,
    daysLeft,
  });

  const overallRecover = recoverySnapshot(
    pace,
    buffer,
    dailyLimit,
  ).recoveryDays;
  const coveredByUnusedDays = unusedDaysCoverToday(
    todaySpend,
    dailyLimit,
    buffer,
    pace,
  );
  const showReset =
    Boolean(onResetWindow) &&
    !needsSetup &&
    !muteWarnings &&
    dailyLimit > 0 &&
    !coveredByUnusedDays &&
    overallRecover > 0;

  return (
    <div
      className={clsx("pace-banner", `tone-${tone}`)}
      role={tone === "bad" ? "alert" : "status"}
    >
      <div className="pace-banner-icon">{icon}</div>
      <div className="pace-banner-body">
        <p className="pace-banner-title">{title}</p>
        {sub ? <p className="pace-banner-sub">{sub}</p> : null}
        {showReset ? (
          <button
            type="button"
            className="btn secondary pace-banner-action"
            onClick={onResetWindow}
          >
            Үлдсэн мөнгөөр төсвөө шинэчлэх
          </button>
        ) : null}
      </div>
    </div>
  );
}
