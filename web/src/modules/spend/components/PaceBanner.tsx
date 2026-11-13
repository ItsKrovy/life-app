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

  if (overallRecover > 0) {
    const cashLimited = overallRecover > window.spendingRecoveryDays;
    return {
      tone: overToday ? "bad" : "warn",
      icon: overToday ? <AlertTriangle size={22} /> : <HeartPulse size={22} />,
      title: cashLimited ? (
        <>
          Need <strong>{pluralDays(overallRecover)}</strong> at {formatMoney(0, currency)} to cover the remaining plan
        </>
      ) : (
        <>
          Average is {formatMoney(window.average, currency)}/day — need{" "}
          <strong>{pluralDays(overallRecover)}</strong> at {formatMoney(0, currency)} to recover
        </>
      ),
      sub: (
        <>
          {cashLimited ? (
            <>
              Cash is {formatMoney(window.cashDeficit, currency)} short of funding future days at the{" "}
              {formatMoney(window.dailyPlan, currency)}/day plan. Assumes no further spending; waiting does not add money.
            </>
          ) : (
            <>
              {formatMoney(windowSpent, currency)} over {pluralDays(windowDays)} ·{" "}
              {formatMoney(window.deficit, currency)} above the{" "}
              {formatMoney(window.dailyPlan, currency)}/day plan. Assumes no further spending.
            </>
          )}
          {daysLeft !== undefined && overallRecover >= daysLeft
            ? " Recovery extends beyond this balance window."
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
      title: `You're averaging ${formatMoney(window.average, currency)}/day`,
      sub: (
        <>
          {formatMoney(headroom, currency)} under{" "}
          {formatMoney(window.dailyPlan, currency)}/day plan over {pluralDays(windowDays)}.
          {overToday ? <> Today is {formatMoney(todaySpend - dailyLimit, currency)} above the live survive-on budget.</> : null}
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
            Reset from remaining
          </button>
        ) : null}
      </div>
    </div>
  );
}
