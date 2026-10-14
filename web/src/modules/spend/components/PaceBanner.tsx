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
  recoveryDays,
  todayRecoveryDays,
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
}): { tone: PaceTone; icon: ReactNode; title: ReactNode; sub: ReactNode } {
  const {
    todaySpend,
    dailyLimit,
    pace,
    currency,
    buffer,
    muteWarnings,
    needsSetup,
  } = props;

  if (needsSetup) {
    return {
      tone: "neutral",
      icon: <Target size={22} />,
      title: "No survive-on budget yet",
      sub: "Set a current balance + end date, or a default daily amount.",
    };
  }

  if (muteWarnings) {
    return {
      tone: "neutral",
      icon: <PauseCircle size={22} />,
      title: "Recovery warnings paused",
      sub: "End date has passed. Set a new current balance and end date.",
    };
  }

  if (dailyLimit <= 0) {
    return {
      tone: "bad",
      icon: <AlertTriangle size={22} />,
      title: "No spendable balance left",
      sub: "Your survive-on budget is depleted. Update your balance when more money arrives.",
    };
  }

  const todayRecover = todayRecoveryDays(todaySpend, dailyLimit);
  const windowDays =
    buffer && buffer.daysElapsed > 0 ? buffer.daysElapsed : pace.days;
  const windowSpent =
    buffer && buffer.daysElapsed > 0 ? buffer.spent : pace.total;
  const overallRecover = recoveryDays(windowSpent, windowDays, dailyLimit);
  const overToday = todaySpend > dailyLimit;
  const overPace = pace.days > 0 && pace.average > dailyLimit;
  const underPace = pace.days > 0 && pace.average <= dailyLimit;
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
      title: "You spent over the survive-on budget, but quieter days cover it",
      sub: (
        <>
          Today is {formatMoney(todaySpend - dailyLimit, currency)} over the{" "}
          {formatMoney(dailyLimit, currency)} cap
          {priorDays > 0 ? (
            <>
              , but you spent little or nothing across the previous{" "}
              {pluralDays(priorDays)}
            </>
          ) : null}
          . Average is still{" "}
          {formatMoney(
            windowDays > 0 ? windowSpent / windowDays : todaySpend,
            currency,
          )}
          /day
          {leftover > 0 ? (
            <> · {formatMoney(leftover, currency)} leftover</>
          ) : null}
          .
        </>
      ),
    };
  }

  if (overToday && todayRecover > 0) {
    const recover = overallRecover > 0 ? overallRecover : todayRecover;
    return {
      tone: "bad",
      icon: <AlertTriangle size={22} />,
      title: (
        <>
          You spent {formatMoney(todaySpend, currency)} today — need{" "}
          <strong>{pluralDays(recover)}</strong> to recover
        </>
      ),
      sub: (
        <>
          {formatMoney(todaySpend - dailyLimit, currency)} over the{" "}
          {formatMoney(dailyLimit, currency)}/day survive-on budget. {pluralDays(recover)}{" "}
          at ₮0 to get back under.
        </>
      ),
    };
  }

  if (overPace && overallRecover > 0) {
    return {
      tone: "warn",
      icon: <HeartPulse size={22} />,
      title: (
        <>
          Average is {formatMoney(pace.average, currency)}/day — need{" "}
          <strong>{pluralDays(overallRecover)}</strong> to recover
        </>
      ),
      sub: (
        <>
          {formatMoney(pace.total, currency)} over {pace.days} days ·{" "}
          {formatMoney(pace.overBudget, currency)} above{" "}
          {formatMoney(dailyLimit, currency)}/day.
        </>
      ),
    };
  }

  if (underPace && pace.days >= 1) {
    const headroom = dailyLimit - pace.average;
    return {
      tone: "good",
      icon: <CheckCircle2 size={22} />,
      title: `You're averaging ${formatMoney(pace.average, currency)}/day`,
      sub: (
        <>
          {formatMoney(headroom, currency)} under{" "}
          {formatMoney(dailyLimit, currency)}/day.
        </>
      ),
    };
  }

  return {
    tone: "neutral",
    icon: <Target size={22} />,
    title: `Survive on: ${formatMoney(dailyLimit, currency)}`,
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
  });

  const todayRecover = todayRecoveryDays(todaySpend, dailyLimit);
  const windowDays =
    buffer && buffer.daysElapsed > 0 ? buffer.daysElapsed : pace.days;
  const windowSpent =
    buffer && buffer.daysElapsed > 0 ? buffer.spent : pace.total;
  const overallRecover = recoveryDays(windowSpent, windowDays, dailyLimit);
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
    (todayRecover > 0 || overallRecover > 0);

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
            Reset from remaining
          </button>
        ) : null}
      </div>
    </div>
  );
}
