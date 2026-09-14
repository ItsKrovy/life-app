import clsx from "clsx";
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
          <span className="stat-grid-summary-label">Survival</span>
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
            <StatChip label="Status" value="Ended" />
            {survival.endDate && (
              <StatChip
                label="Ended on"
                value={format(survival.endDate, "MMM d")}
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
            <h3>End date has passed</h3>
            <p className="muted">
              Ended
              {survival.endDate && (
                <>
                  {" "}
                  <strong>{format(survival.endDate, "MMM d")}</strong>
                </>
              )}
              . Set a new current balance and end date — this archives the
              last cycle and starts over.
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
        chips={<StatChip label="Status" value="Not set" />}
      >
        <div className="survival-head">
          <div className="pace-banner-icon">
            <Wallet size={22} />
          </div>
          <div>
            <h3>How do you want to budget?</h3>
            <p className="muted">
              <strong>Current balance</strong> + end date, or a{" "}
              <strong>default daily amount</strong>.
            </p>
          </div>
        </div>
        {showForm && (
          <div className="survival-form-wrap">
            <div
              className="setup-choice"
              role="group"
              aria-label="Budget setup"
            >
              <button
                type="button"
                className={clsx(
                  "setup-choice-btn",
                  setupPick === "balance" && "active",
                )}
                onClick={() => setSetupPick("balance")}
              >
                <strong>Current balance</strong>
                <span>How much you have + an end date</span>
              </button>
              <button
                type="button"
                className={clsx(
                  "setup-choice-btn",
                  setupPick === "daily_default" && "active",
                )}
                onClick={() => setSetupPick("daily_default")}
              >
                <strong>Default daily amount</strong>
                <span>A hard limit per day, no pot</span>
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
        chips={<StatChip label="Mode" value="Daily amount" />}
      >
        <div className="survival-head">
          <div className="pace-banner-icon">
            <Coins size={22} />
          </div>
          <div>
            <h3>Default daily amount</h3>
            <p className="muted">Daily limit only.</p>
          </div>
        </div>
        {showForm && (
          <div className="survival-form-wrap">
            <div
              className="setup-choice"
              role="group"
              aria-label="Switch setup"
            >
              <button
                type="button"
                className={clsx(
                  "setup-choice-btn",
                  setupPick === "balance" && "active",
                )}
                onClick={() => setSetupPick("balance")}
              >
                <strong>Switch to current balance</strong>
                <span>Enter what you have and an end date</span>
              </button>
              <button
                type="button"
                className={clsx(
                  "setup-choice-btn",
                  setupPick === "daily_default" && "active",
                )}
                onClick={() => setSetupPick("daily_default")}
              >
                <strong>Change daily amount</strong>
                <span>Update the default limit</span>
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
            label="Survive on"
            value={
              broke
                ? "Depleted"
                : `${formatMoney(Math.max(0, survival.dailySurvival), currency)}/day`
            }
            className={broke ? "text-bad" : undefined}
          />
          <StatChip
            label="Remaining"
            value={formatMoney(survival.remaining, currency)}
            className={broke ? "text-bad" : undefined}
          />
          <StatChip
            label="Spent"
            value={formatMoney(survival.spentThisCycle, currency)}
          />
          <StatChip
            label={
              survival.endDate
                ? `Until ${format(survival.endDate, "MMM d")}`
                : "Days left"
            }
            value={pluralDays(survival.daysLeft)}
          />
          {survival.paydayKeep > 0 && (
            <StatChip
              label="Payday keep"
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
              ? "Balance depleted"
              : `At least ${formatMoney(Math.max(0, survival.dailySurvival), currency)}/day to survive`}
          </h3>
          <p className="muted">
            {broke ? (
              <>
                You&apos;ve spent{" "}
                {formatMoney(survival.spentThisCycle, currency)} of{" "}
                {formatMoney(pot, currency)}
                {survival.saveThisMonth || survival.paydayKeep > 0
                  ? " spendable"
                  : ""}
                {survival.endDate && (
                  <> — end date {format(survival.endDate, "MMM d")}</>
                )}
                .
              </>
            ) : (
              <>
                {formatMoney(survival.remaining, currency)} left of{" "}
                {formatMoney(pot, currency)}
                {survival.saveThisMonth || survival.paydayKeep > 0
                  ? " spendable"
                  : ""} ·{" "}
                {pluralDays(survival.daysLeft)} until{" "}
                {survival.endDate
                  ? format(survival.endDate, "MMM d")
                  : "the end date"}
              </>
            )}
          </p>
        </div>
      </div>

      <div className="survival-metrics">
        <div>
          <span className="muted">Remaining</span>
          <strong className={clsx(broke && "text-bad")}>
            {formatMoney(survival.remaining, currency)}
          </strong>
        </div>
        <div>
          <span className="muted">Spent this window</span>
          <strong>{formatMoney(survival.spentThisCycle, currency)}</strong>
        </div>
        <div>
          <span className="muted">Baseline (even split)</span>
          <strong>{formatMoney(survival.baselineDaily, currency)}/day</strong>
        </div>
        <div>
          <span className="muted">Days left</span>
          <strong>{survival.daysLeft}</strong>
        </div>
      </div>

      {survival.saveThisMonth && (
        <p className="muted survival-save-note">
          Saving {survival.savePercent}%
          {survival.savingsReserved > 0
            ? ` (${formatMoney(survival.savingsReserved, currency)})`
            : ""}{" "}
          this cycle
          {survival.savingsReserved > 0 &&
          Math.round(
            (survival.balance ?? 0) * (survival.savePercent / 100),
          ) < survival.savingsReserved
            ? ` — ${formatMoney(survival.savingsReserved, currency)} national-savings minimum`
            : ""}
          . Change that when you start a new cycle in Settings.
        </p>
      )}
      {survival.paydayKeep > 0 && (
        <p className="muted survival-save-note">
          Payday keep {formatMoney(survival.paydayKeep, currency)} — still on
          the account at the end date, held out of leftover and recovery math.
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
            ? `${((survival.spentThisCycle / pot) * 100).toFixed(0)}% of ${survival.saveThisMonth || survival.paydayKeep > 0 ? "spendable " : ""}balance used`
            : "—"}
        </span>
        {survival.cycleStart && (
          <span>
            Counting spend since {format(survival.cycleStart, "MMM d")}
          </span>
        )}
      </div>
      {onResetWindow && (
        <button
          type="button"
          className="btn secondary"
          onClick={onResetWindow}
        >
          Reset from remaining
        </button>
      )}
    </SurvivalShell>
  );
}
