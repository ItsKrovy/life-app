import { Link } from "@tanstack/react-router";
import {
  CalendarDays,
  HandCoins,
  Scale,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { endOfMonth, format, startOfMonth } from "date-fns";
import { useState, useSyncExternalStore } from "react";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { billAdvice } from "@/modules/subscriptions/lib/advice";
import { BillSpendCard } from "@/modules/subscriptions/spend-card";
import { BudgetBar } from "../components/BudgetBar";
import { CategoryChart } from "../components/CategoryChart";
import { DashboardTabs } from "../components/DashboardTabs";
import { ExpenseList } from "../components/ExpenseList";
import { LoanCard } from "../components/LoanCard";
import { WishCard } from "../components/WishCard";
import { PaceBanner } from "../components/PaceBanner";
import { RefreshBalanceButton } from "../components/RefreshBalanceButton";
import { ResetWindowDialog } from "../components/ResetWindowDialog";
import { SelfTaxCard } from "../components/SelfTaxCard";
import { SpendToggles, TrackingPausedBanner } from "../components/SpendToggles";
import { StatCard } from "../components/StatCard";
import { StatChip, StatGrid } from "../components/StatGrid";
import { ForeseeSlider } from "../components/ForeseeSlider";
import { SurvivalCard } from "../components/SurvivalCard";
import { TrendChart } from "../components/TrendChart";
import {
  useAppData,
  useBudget,
  useExpenses,
  useLoans,
  useResetSpendWindow,
  useRevenue,
  useSelfTax,
  useSettings,
  useWishes,
} from "../hooks/useFinance";
import { activeLoans, soonestLoan } from "../lib/loans";
import {
  activeWishes,
  adviseWish,
  pickWishToTrack,
  wishLabel,
} from "../lib/wishes";
import { formatMoney, formatShortAmount, pluralDays } from "../lib/format";
import { survivalSnapshot } from "../lib/revenue";
import {
  categoryBreakdown,
  confidentSpendBuffer,
  dailySeries,
  thisMonthTotal,
  thisWeekTotal,
  totalOnDate,
  trackingPace,
  foreseeThroughEnd,
  foreseeSpendWindow,
  liveWindowExpenses,
  unusedDaysCoverToday,
} from "../lib/stats";
import { canResetSpendWindow } from "../lib/reset-window";
import { DEFAULT_PAYDAY } from "../types";

export function DashboardPage() {
  const { data: appData } = useAppData();
  const { data: expenses = [] } = useExpenses();
  const { data: budget } = useBudget();
  const { data: settings } = useSettings();
  const { data: revenueConfig } = useRevenue();
  const { data: selfTax } = useSelfTax();
  const { data: allLoans = [] } = useLoans();
  const { data: allWishes = [] } = useWishes();
  const subscriptions = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );
  const resetWindow = useResetSpendWindow();
  const [resetOpen, setResetOpen] = useState(false);
  const currency = settings?.currency ?? "MNT";
  const now = new Date();
  const pendingLoans = activeLoans(allLoans);
  const nextLoan = soonestLoan(pendingLoans);
  const pendingWishes = activeWishes(allWishes);

  const survival = survivalSnapshot(
    revenueConfig ?? { payday: DEFAULT_PAYDAY, entries: [] },
    expenses,
    now,
  );
  const dailyLimit =
    budget && budget.dailyLimit > 0
      ? budget.dailyLimit
      : survival.status === "active" && survival.baselineDaily > 0
        ? Math.round(survival.baselineDaily)
        : 0;
  const hasHardLimit = dailyLimit > 0;
  const muteWarnings = survival.awaitingBalance;
  const needsSetup = !hasHardLimit && survival.status !== "active";

  // When a balance window is active, soft daily target can mirror survival allowance
  // (hard disaster limit stays dailyLimit from settings).
  const effectiveSoftCap =
    survival.status === "active" && survival.dailySurvival > 0
      ? hasHardLimit
        ? Math.min(dailyLimit, Math.max(0, survival.dailySurvival))
        : Math.max(0, survival.dailySurvival)
      : dailyLimit;

  const windowExpenses = liveWindowExpenses(expenses, revenueConfig);
  const todayTotal = totalOnDate(windowExpenses, now);
  const pace = trackingPace(windowExpenses, dailyLimit, now);
  const canReset = Boolean(appData && canResetSpendWindow(appData, now));
  const openReset = canReset ? () => setResetOpen(true) : undefined;
  const weekTotal = thisWeekTotal(expenses, now);
  const monthTotal = thisMonthTotal(expenses, now);
  const series = dailySeries(expenses, 14, now);
  const breakdown = categoryBreakdown(
    expenses,
    startOfMonth(now),
    endOfMonth(now),
  );
  const daysInMonth = endOfMonth(now).getDate();
  const monthlyCap =
    survival.status === "active" && survival.spendable > 0
      ? survival.spendable
      : (budget?.monthlyLimit ?? (hasHardLimit ? dailyLimit * daysInMonth : 0));

  const buffer = confidentSpendBuffer(survival, expenses, dailyLimit, now);
  const canSpend = buffer?.amount ?? 0;
  const bills = billAdvice(
    subscriptions,
    muteWarnings || !buffer ? null : canSpend,
    format(now, "yyyy-MM-dd"),
    currency,
  );
  const afterBills =
    bills.dueSoonCount > 0
      ? bills.safeToSpend
      : muteWarnings || !buffer
        ? null
        : canSpend;
  const nextWish = nextLoan
    ? null
    : pickWishToTrack(pendingWishes, afterBills ?? undefined);
  const leftoverAdvice = nextWish
    ? adviseWish(nextWish, {
        leftover: afterBills ?? undefined,
        dailyPlan:
          buffer && buffer.dailyPlan > 0 ? buffer.dailyPlan : undefined,
      })
    : null;

  const avgTone =
    muteWarnings || !hasHardLimit
      ? "default"
      : pace.days === 0
        ? "default"
        : pace.average > dailyLimit
          ? "bad"
          : pace.average > dailyLimit * 0.85
            ? "warn"
            : "good";

  const todayCovered = unusedDaysCoverToday(
    todayTotal,
    dailyLimit,
    buffer,
    pace,
  );
  const todayTone =
    muteWarnings || !hasHardLimit
      ? "accent"
      : todayTotal > dailyLimit
        ? todayCovered
          ? "warn"
          : "bad"
        : todayTotal > dailyLimit * 0.85
          ? "warn"
          : "accent";

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">{format(now, "EEEE, MMMM d")}</p>
          <h1>Daily pace</h1>
        </div>
        <div className="page-header-actions">
          <SpendToggles compact />
          <RefreshBalanceButton />
          <Link
            to="/$module/$"
            params={{ module: "spend", _splat: "expenses" }}
            className="btn ghost"
          >
            View all expenses
          </Link>
        </div>
      </header>
      <TrackingPausedBanner />
      <DashboardTabs
        storageKey="home-focus-tab"
        ariaLabel="Daily planning views"
        className="dashboard-focus-tabs"
        tabs={[
          {
            id: "overview",
            label: "Overview",
            content: (
              <div className="dashboard-focus-pane">
                <section className="card survival-section">
                  <SurvivalCard
                    survival={survival}
                    currency={currency}
                    onResetWindow={openReset}
                  />
                </section>
                {survival.status === "active" && survival.daysLeft > 1 && (
                  <ForeseeSlider
                    points={foreseeThroughEnd({
                      todaySpend: todayTotal,
                      dailyLimit,
                      remaining: survival.remaining,
                      daysLeft: survival.daysLeft,
                      leftoverToday: muteWarnings || !buffer ? 0 : canSpend,
                      dailyPlan: buffer && buffer.dailyPlan > 0 ? buffer.dailyPlan : 0,
                      today: now,
                      ...foreseeSpendWindow(buffer, pace, todayTotal),
                    })}
                    dailyLimit={dailyLimit}
                    currency={currency}
                  />
                )}
              </div>
            ),
          },
          {
            id: "commitments",
            label: `Commitments${bills.dueSoonCount > 0 ? ` · ${bills.dueSoonCount}` : ""}`,
            content: (
              <div className="dashboard-focus-pane">
                <BillSpendCard advice={bills} />
                <LoanCard
                  loans={pendingLoans}
                  currency={currency}
                  dailyPace={
                    survival.status === "active" && survival.dailySurvival > 0
                      ? survival.dailySurvival
                      : hasHardLimit
                        ? dailyLimit
                        : undefined
                  }
                  leftover={afterBills ?? undefined}
                />
              </div>
            ),
          },
          {
            id: "goals",
            label: "Goals",
            content: (
              <div className="dashboard-focus-pane">
                {pendingLoans.length === 0 && pendingWishes.length > 0 ? (
                  <WishCard
                    wishes={pendingWishes}
                    currency={currency}
                    leftover={afterBills ?? undefined}
                    dailyPlan={
                      buffer && buffer.dailyPlan > 0 ? buffer.dailyPlan : undefined
                    }
                  />
                ) : (
                  <div className="card empty-state">
                    <p>{pendingLoans.length > 0 ? "Clear commitments first" : "No active goals"}</p>
                    <span>{pendingLoans.length > 0 ? "Wish planning resumes after the current loan is cleared." : "Add a wish in Settings when you have something to plan for."}</span>
                  </div>
                )}
              </div>
            ),
          },
        ]}
      />
      <StatGrid
        storageKey="home-stat-grid-open"
        summary={
          <>
            <StatChip
              label="Spent today"
              value={formatMoney(todayTotal, currency)}
            />
            <StatChip
              label={
                survival.status === "active" ? "Survive on" : "Daily average"
              }
              value={
                survival.status === "active"
                  ? formatMoney(Math.max(0, survival.dailySurvival), currency)
                  : formatMoney(pace.average, currency)
              }
            />
            <StatChip
              label={bills.dueSoonCount > 0 ? "After bills" : "Can spend"}
              value={
                afterBills === null ? "—" : formatMoney(afterBills, currency)
              }
            />
            {selfTax.accrued > 0 && (
              <StatChip
                label="Self-tax"
                value={formatShortAmount(selfTax.accrued)}
              />
            )}
            {nextLoan && (
              <StatChip
                label="Loan due"
                value={formatShortAmount(nextLoan.amount)}
              />
            )}
            {nextWish && (
              <StatChip
                label="Saving for"
                value={formatShortAmount(nextWish.amount)}
              />
            )}
          </>
        }
      >
        <StatCard
          label="Spent today"
          value={formatMoney(todayTotal, currency)}
          hint={
            muteWarnings
              ? "Set a new current balance"
              : !hasHardLimit
                ? "No daily limit"
                : todayTotal === 0
                  ? `Limit ${formatMoney(dailyLimit, currency)}`
                  : todayTotal > dailyLimit
                    ? todayCovered
                      ? "Over today — leftover covers it"
                      : `${formatMoney(todayTotal - dailyLimit, currency)} over`
                    : `${formatMoney(dailyLimit - todayTotal, currency)} left today`
          }
          icon={<Wallet size={18} />}
          tone={todayTone}
        />
        <StatCard
          label={
            survival.status === "active"
              ? "Survive on (today)"
              : "Daily average"
          }
          value={
            survival.status === "active"
              ? formatMoney(Math.max(0, survival.dailySurvival), currency)
              : formatMoney(pace.average, currency)
          }
          hint={
            survival.status === "active"
              ? `Remaining ÷ ${survival.daysLeft} day${survival.daysLeft === 1 ? "" : "s"}`
              : pace.days === 0
                ? undefined
                : `${pace.days} day${pace.days === 1 ? "" : "s"}`
          }
          icon={<Scale size={18} />}
          tone={
            survival.status === "active"
              ? survival.remaining <= 0
                ? "bad"
                : "good"
              : avgTone
          }
        />
        <StatCard
          label="This week"
          value={formatMoney(weekTotal, currency)}
          hint={`≈ ${formatMoney(weekTotal / 7, currency)}/day this week`}
          icon={<CalendarDays size={18} />}
        />
        <StatCard
          label="Hard daily limit"
          value={hasHardLimit ? formatMoney(dailyLimit, currency) : "Not set"}
          hint={
            !hasHardLimit
              ? undefined
              : survival.status === "active"
                ? `Soft target ~${formatMoney(effectiveSoftCap, currency)}`
                : undefined
          }
          icon={<TrendingUp size={18} />}
        />
        <StatCard
          className="stat-card-featured"
          label={bills.dueSoonCount > 0 ? "Leftover after bills" : "Leftover"}
          value={afterBills === null ? "—" : formatMoney(afterBills, currency)}
          hint={
            muteWarnings
              ? "Set a new current balance"
              : leftoverAdvice?.leftoverCovers
                ? `Covers ${wishLabel(leftoverAdvice.wish)}`
                : leftoverAdvice && leftoverAdvice.daysToCover != null
                  ? `${formatMoney(leftoverAdvice.stillNeeded, currency)} more · ~${pluralDays(leftoverAdvice.daysToCover)}`
                  : leftoverAdvice && leftoverAdvice.stillNeeded > 0
                    ? `${formatMoney(leftoverAdvice.stillNeeded, currency)} more`
                    : !buffer
                      ? undefined
                      : canSpend > 0 && buffer.expected > 0
                        ? `${formatMoney(buffer.spent, currency)} of ${formatMoney(buffer.expected, currency)} planned`
                        : buffer.daysElapsed > 0 &&
                            buffer.spent > buffer.expected
                          ? "Over planned pace"
                          : "On planned pace"
          }
          icon={<HandCoins size={18} />}
          tone={
            muteWarnings || !buffer
              ? "default"
              : (afterBills ?? 0) > 0
                ? "good"
                : "default"
          }
        />
        <PaceBanner
          todaySpend={todayTotal}
          dailyLimit={dailyLimit}
          pace={pace}
          buffer={buffer}
          currency={currency}
          muteWarnings={muteWarnings}
          needsSetup={needsSetup}
          onResetWindow={openReset}
        />
        <SelfTaxCard
          accrued={selfTax.accrued}
          rate={selfTax.rate}
          currency={currency}
        />
      </StatGrid>

      <DashboardTabs
        storageKey="home-dashboard-tab"
        tabs={[
          {
            id: "budget",
            label: "Budget",
            content: (
              <div className="stack-gap">
                <BudgetBar
                  spent={todayTotal}
                  limit={dailyLimit}
                  currency={currency}
                  label="Today vs hard daily limit"
                  footerLeft={
                    muteWarnings
                      ? "Set a new current balance"
                      : !hasHardLimit
                        ? "No hard limit"
                        : todayTotal > dailyLimit
                          ? todayCovered
                            ? "Over today — leftover covers it"
                            : "Over limit"
                          : undefined
                  }
                  footerRight={
                    hasHardLimit
                      ? `Cap ${formatMoney(dailyLimit, currency)}`
                      : "No cap"
                  }
                />
                {survival.status === "active" ? (
                  <BudgetBar
                    spent={survival.spentThisCycle}
                    limit={survival.spendable}
                    currency={currency}
                    label="Current balance window"
                    footerLeft={`${formatMoney(survival.remaining, currency)} left`}
                    footerRight={`Until ${survival.endDate ? format(survival.endDate, "MMM d") : "end date"}`}
                  />
                ) : (
                  <BudgetBar
                    spent={monthTotal}
                    limit={monthlyCap}
                    currency={currency}
                    label="This month"
                    footerLeft={`${formatMoney(monthTotal, currency)} spent`}
                    footerRight={`Cap ${formatMoney(monthlyCap, currency)}`}
                  />
                )}
                {pace.days > 0 && !muteWarnings && (
                  <div className="mom-row pace-explain">
                    <span>
                      <strong>{formatMoney(pace.total, currency)}</strong> over{" "}
                      <strong>{pace.days}</strong> day
                      {pace.days === 1 ? "" : "s"}
                      {pace.start && <> since {format(pace.start, "MMM d")}</>}
                    </span>
                  </div>
                )}
              </div>
            ),
          },
          {
            id: "trend",
            label: "Trend",
            extra: (
              <span className="muted">
                Dashed line = {formatMoney(dailyLimit, currency)} limit
              </span>
            ),
            content: (
              <TrendChart
                data={series}
                currency={currency}
                dailyLimit={dailyLimit}
              />
            ),
          },
          {
            id: "category",
            label: "Categories",
            extra: (
              <span className="muted">{formatMoney(monthTotal, currency)}</span>
            ),
            content: <CategoryChart data={breakdown} currency={currency} />,
          },
          {
            id: "recent",
            label: "Recent",
            extra: (
              <Link
                to="/$module/$"
                params={{ module: "spend", _splat: "expenses" }}
                className="text-link"
              >
                See all
              </Link>
            ),
            content: (
              <ExpenseList expenses={expenses} currency={currency} limit={6} />
            ),
          },
        ]}
      />
      <ResetWindowDialog
        open={resetOpen}
        data={appData}
        currency={currency}
        pending={resetWindow.isPending}
        onCancel={() => setResetOpen(false)}
        onConfirm={(paydayKeep) => {
          void resetWindow.mutateAsync({ paydayKeep }).then(() => {
            setResetOpen(false);
          });
        }}
      />
    </div>
  );
}
