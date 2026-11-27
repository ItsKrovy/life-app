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
import {
  recoverySnapshot,
  unusedDaysCoverToday,
} from "../lib/stats";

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
      title: "Өдрийн төсөв тохируулаагүй",
      sub: "Одоогийн үлдэгдэл, дуусах огноо эсвэл өдрийн тогтмол төсөв оруулна уу.",
    };
  }

  if (muteWarnings) {
    return {
      tone: "neutral",
      icon: <PauseCircle size={22} />,
      title: "Төсвийн анхааруулга түр зогссон",
      sub: "Мөчлөг дууссан. Шинэ үлдэгдэл, дуусах огноо оруулна уу.",
    };
  }

  if (dailyLimit <= 0) {
    return {
      tone: "bad",
      icon: <AlertTriangle size={22} />,
      title: "Зарлагын төсөв дууссан",
      sub: "Дахин орлого орсны дараа төсвөө Тохиргооноос шинэчилнэ үү.",
    };
  }

  const window = recoverySnapshot(pace, buffer, dailyLimit);
  const windowDays = window.days;
  const windowSpent = window.spent;
  const overallRecover = window.recoveryDays;
  const overToday = todaySpend > dailyLimit;
  const underPace = windowDays > 0 && window.dailyPlan > 0 && overallRecover === 0;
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
      title: "Өнөөдрийн хэтрэлтийг өмнөх өдрүүдийн илүүдэл нөхөж байна",
      sub: `Өнөөдөр ${formatMoney(dailyLimit, currency)}-ийн төсвөөс ${formatMoney(todaySpend - dailyLimit, currency)}-өөр хэтэрсэн.${priorDays > 0 ? ` Өмнөх ${priorDays} хоногт бага зарцуулсан тул дундаж нь` : " Дундаж нь"} өдөрт ${formatMoney(windowDays > 0 ? windowSpent / windowDays : todaySpend, currency)}.${leftover > 0 ? ` Илүүдэл ${formatMoney(leftover, currency)}.` : ""}`,
    };
  }

  if (overallRecover > 0) {
    const cashLimited = overallRecover > window.spendingRecoveryDays;
    return {
      tone: overToday ? "bad" : "warn",
      icon: overToday ? <AlertTriangle size={22} /> : <HeartPulse size={22} />,
      title: (
        <>
          {cashLimited ? "Үлдсэн өдрүүдийн төсвийг хангахад" : `Дундаж ${formatMoney(window.average, currency)}/өдөр · Төсвөө нөхөхөд`}{" "}
          <strong>{pluralDays(overallRecover)}</strong> {formatMoney(0, currency)} зарцуулах шаардлагатай
        </>
      ),
      sub: (
        <>
          {cashLimited
            ? `Өдөрт ${formatMoney(window.dailyPlan, currency)} зарцуулах төлөвлөгөөг хангахад ${formatMoney(window.cashDeficit, currency)} дутуу. Тооцоонд нэмэлт зарлага ороогүй. Хүлээснээр үлдэгдэл нэмэгдэхгүй.`
            : `${windowDays} хоногт ${formatMoney(windowSpent, currency)} зарцуулсан. Энэ нь ${formatMoney(window.dailyPlan, currency)}/өдрийн төсвөөс ${formatMoney(window.deficit, currency)}-өөр их. Тооцоонд нэмэлт зарлага ороогүй.`}
          {daysLeft !== undefined && overallRecover >= daysLeft
            ? " Төсвөө нөхөх хугацаа энэ мөчлөгөөс хэтэрнэ."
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
      title: `Өдрийн дундаж зарлага ${formatMoney(window.average, currency)}`,
      sub: `${windowDays} хоногийн дундаж зарлага ${formatMoney(window.dailyPlan, currency)}/өдрийн төсвөөс ${formatMoney(headroom, currency)}-өөр бага.${overToday ? ` Өнөөдрийн зарлага төсвөөс ${formatMoney(todaySpend - dailyLimit, currency)}-өөр хэтэрсэн.` : ""}`,
    };
  }

  return {
    tone: "neutral",
    icon: <Target size={22} />,
    title: `Амьдрах: ${formatMoney(dailyLimit, currency)}`,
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

  const overallRecover = recoverySnapshot(pace, buffer, dailyLimit).recoveryDays;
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
            үлдсэнээс сэргээх
          </button>
        ) : null}
      </div>
    </div>
  );
}
