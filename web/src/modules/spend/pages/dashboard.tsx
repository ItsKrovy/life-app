import { DataLoading, DataBoundary } from "@/components/ui/data-loading";
import { useEstimates } from "@/modules/subscriptions/lib/use-estimates";
import { SavingsReminders } from "../components/SavingsReminders";
import { BalanceHero } from "../components/BalanceHero";
import { BalanceComparisonCard } from "../components/BalanceComparisonCard";
import { buildBalanceComparison } from "../lib/balance-comparison";
import { SpendingActivity } from "../components/SpendingActivity";
import { Link } from "@tanstack/react-router";
import {
  Plus,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  Gift,
  HandCoins,
  CircleHelp,
  Hourglass,
  Landmark,
  PiggyBank,
  RotateCcw,
  Scale,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { format } from "date-fns";
import { useState, useSyncExternalStore } from "react";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { billAdvice } from "@/modules/subscriptions/lib/advice";
import { BillSpendCard } from "@/modules/subscriptions/spend-card";
import { ForeseeSlider } from "../components/ForeseeSlider";
import { FinanceOverviewLink } from "@/modules/ai/finance-overview-link";
import { AddExpenseDialog } from "../components/AddExpenseDialog";
import { LoanCard } from "../components/LoanCard";
import { OverviewCard, type OverviewMetric } from "../components/OverviewCard";
import { PaceBanner } from "../components/PaceBanner";
import { RefreshBalanceButton } from "../components/RefreshBalanceButton";
import { ResetWindowDialog } from "../components/ResetWindowDialog";
import { SpendToggles, TrackingPausedBanner } from "../components/SpendToggles";
import { WishCard } from "../components/WishCard";
import {
  useAppData,
  useBudget,
  useExpenses,
  useLoans,
  useResetSpendWindow,
  useRestoreSpendWindow,
  useRevenue,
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
import { survivalWithBillHold } from "../lib/bill-hold";
import {
  confidentSpendBuffer,
  spendingPlanDaily,
  billFundingWindow,
  foreseeSpendWindow,
  foreseeThroughEnd,
  liveWindowExpenses,
  thisMonthTotal,
  thisWeekTotal,
  totalOnDate,
  trackingPace,
} from "../lib/stats";
import { canResetSpendWindow, canRestoreSpendWindow } from "../lib/reset-window";
import { DEFAULT_PAYDAY } from "../types";

export function DashboardPage() {
  const { data: appData } = useAppData();
  const { data: expenses = [] } = useExpenses();
  const { data: budget } = useBudget();
  const { data: settings } = useSettings();
  const { data: revenueConfig } = useRevenue();
  const { data: allLoans = [] } = useLoans();
  const { data: allWishes = [] } = useWishes();
  const rawSubscriptions = useSyncExternalStore(
    subscriptionsStore.subscribe,
    subscriptionsStore.get,
    subscriptionsStore.getServer,
  );

  const { data: subscriptions, isLoading: estimatesLoading } = useEstimates(rawSubscriptions);
  const resetWindow = useResetSpendWindow();
  const restoreWindow = useRestoreSpendWindow();
  const [resetOpen, setResetOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [foreseeDay, setForeseeDay] = useState(1);
  const currency = settings?.currency ?? "MNT";
  const now = new Date();
  const pendingLoans = activeLoans(allLoans);
  const nextLoan = soonestLoan(pendingLoans);
  const pendingWishes = activeWishes(allWishes);

  const survival = survivalWithBillHold(
    revenueConfig ?? { payday: DEFAULT_PAYDAY, entries: [] },
    expenses,
    now,
    subscriptions,
  );
  const dailyLimit = survival.status === "active"
    ? Math.max(0, survival.dailySurvival)
    : Math.max(0, budget?.dailyLimit ?? 0);
  const hasHardLimit = survival.status === "active" || dailyLimit > 0;
  const muteWarnings = survival.awaitingBalance;
  const needsSetup = !hasHardLimit && survival.status !== "active";

  const windowExpenses = liveWindowExpenses(expenses, revenueConfig);
  const todayTotal = totalOnDate(windowExpenses, now);
  const pace = trackingPace(windowExpenses, dailyLimit, now);
  const canReset = Boolean(appData && canResetSpendWindow(appData, now));
  const openReset = canReset ? () => setResetOpen(true) : undefined;
  const weekTotal = thisWeekTotal(expenses, now);
  const monthTotal = thisMonthTotal(expenses, now);
  const dailyPlan = spendingPlanDaily(survival, dailyLimit);
  const buffer = confidentSpendBuffer(survival, expenses, dailyPlan, now);
  const canSpend = buffer?.amount ?? 0;

  const foreseePoints =
    survival.status === "active" && survival.daysLeft > 1
      ? foreseeThroughEnd({
          todaySpend: todayTotal,
          dailyLimit: dailyPlan,
          remaining: survival.remaining,
          daysLeft: survival.daysLeft,
          leftoverToday: muteWarnings || !buffer ? 0 : canSpend,
          dailyPlan: buffer && buffer.dailyPlan > 0 ? buffer.dailyPlan : 0,
          today: now,
          ...foreseeSpendWindow(buffer, pace, todayTotal),
        })
      : [];
  const selectedForeseeDay = Math.min(
    Math.max(1, foreseeDay),
    Math.max(1, foreseePoints.length),
  );
  const foreseePoint =
    foreseePoints.find((point) => point.day === selectedForeseeDay) ?? null;
  const isForeseeMode = Boolean(foreseePoint && selectedForeseeDay > 1);
  const balanceComparison = !isForeseeMode && appData
    ? buildBalanceComparison(appData, now)
    : null;
  const bankBalance = balanceComparison?.basis === "bank" &&
    balanceComparison.currentBalance !== null && balanceComparison.currentObservedOn
      ? { amount: balanceComparison.currentBalance, observedOn: balanceComparison.currentObservedOn }
      : undefined;
  const viewDate =
    isForeseeMode && foreseePoint
      ? new Date(`${foreseePoint.date}T12:00:00`)
      : now;
  const availableForAdvice = isForeseeMode
    ? (foreseePoint?.leftover ?? 0)
    : muteWarnings || !buffer
      ? null
      : canSpend;

  const bills = billAdvice(
    subscriptions,
    availableForAdvice,
    format(viewDate, "yyyy-MM-dd"),
    currency,
    buffer?.dailyPlan,
    billFundingWindow(survival, buffer, now, viewDate),
    survival.status === "active" && survival.cycleStart && survival.endDate
      ? {
          startDate: format(survival.cycleStart, "yyyy-MM-dd"),
          endDate: format(survival.endDate, "yyyy-MM-dd"),
        }
      : null,
  );
  const afterBills = bills.spendableAfterBills;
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

  const displayAverage = isForeseeMode
    ? (foreseePoint?.averageDaily ?? pace.average)
    : pace.average;
  const displaySurvival = isForeseeMode
    ? (foreseePoint?.dailySurvival ?? survival.dailySurvival)
    : survival.dailySurvival;
  const displayRemaining = isForeseeMode
    ? (foreseePoint?.remaining ?? survival.remaining)
    : survival.remaining;
  const displayDaysLeft = isForeseeMode
    ? (foreseePoint?.daysLeft ?? survival.daysLeft)
    : survival.daysLeft;

  const metrics: OverviewMetric[] = [
    {
      label: "Missing amounts",
      value: formatMoney(appData?.missingAmounts ?? 0, currency),
      detail: "Accumulated unlogged deductions found in bank balances, including fees and purchases below the ₮8,000 SMS alert threshold. Kept across cycles.",
      icon: CircleHelp,
    },
    {
      label: isForeseeMode ? "Projected daily average" : "Spent today",
      value: formatMoney(isForeseeMode ? displayAverage : todayTotal, currency),
      detail: isForeseeMode
        ? `Average after ${selectedForeseeDay - 1} no-spend day${selectedForeseeDay === 2 ? "" : "s"}.`
        : hasHardLimit
          ? `${formatMoney(Math.max(0, dailyLimit - todayTotal), currency)} remains under today's survive-on budget.`
          : "Today's recorded expenses.",
      icon: Wallet,
      tone:
        !hasHardLimit || muteWarnings
          ? "default"
          : (isForeseeMode ? !foreseePoint?.underLimit : todayTotal > dailyLimit)
            ? "bad"
            : "good",
    },
    {
      label: "Reserved Fund",
      value:
        bills.reservedFund.required === null
          ? "—"
          : formatMoney(bills.reservedFund.required, currency),
      detail:
        bills.reservedFund.status === "no_cycle"
          ? "Start a financial cycle to hold essential bills out of this balance."
          : bills.reservedFund.status === "incomplete"
            ? "Some essential bill estimates are unavailable, so the hold is incomplete."
            : bills.reservedFund.funded === null
              ? "Set an active MNT balance to see how much of the hold is funded."
              : `${formatMoney(bills.reservedFund.funded, currency)} still held from your balance${(bills.reservedFund.drawn ?? 0) > 0 ? ` · ${formatMoney(bills.reservedFund.drawn ?? 0, currency)} drawn` : ""}${(bills.reservedFund.shortfall ?? 0) > 0 ? ` · ${formatMoney(bills.reservedFund.shortfall ?? 0, currency)} short` : ""}.`,
      icon: CalendarClock,
      tone:
        (bills.reservedFund.shortfall ?? 0) > 0
          ? "warn"
          : bills.reservedFund.status === "active"
            ? "good"
            : "default",
    },
    {
      label:
        survival.status === "active" ? "Survive on per day" : "Daily average",
      value:
        survival.status === "active"
          ? formatMoney(Math.max(0, displaySurvival), currency)
          : formatMoney(displayAverage, currency),
      detail:
        survival.status === "active"
          ? `${formatMoney(displayRemaining, currency)} in the cycle budget across ${pluralDays(displayDaysLeft)}.`
          : pace.days > 0
            ? `Average across ${pluralDays(pace.days)}.`
            : "No spending pace is available yet.",
      icon: Scale,
      tone:
        survival.status === "active" && displayRemaining <= 0
          ? "bad"
          : "default",
    },
    {
      label: "Spendable after commitments",
      value: afterBills === null ? "—" : formatMoney(afterBills, currency),
      detail:
        bills.markedCount > 0
          ? `${formatMoney(bills.markedTotal ?? 0, currency)} committed across ${bills.markedCount} bill occurrence${bills.markedCount === 1 ? "" : "s"}.`
          : isForeseeMode
            ? `Projected leftover on ${foreseePoint?.label}.`
            : "Unused planned spending available now.",
      icon: HandCoins,
      tone: afterBills != null && afterBills > 0 ? "good" : "default",
    },
    {
      label: "Remaining balance",
      value:
        survival.status === "active"
          ? formatMoney(displayRemaining, currency)
          : "—",
      detail:
        survival.status === "active"
          ? `${formatMoney(survival.spentThisCycle, currency)} spent from ${formatMoney(survival.spendable, currency)} this window.`
          : "Set a current balance to track the remaining window amount.",
      icon: PiggyBank,
      tone:
        survival.status === "active" && displayRemaining <= 0
          ? "bad"
          : "default",
    },
    {
      label: "This week",
      value: formatMoney(weekTotal, currency),
      detail: `${formatMoney(weekTotal / 7, currency)} per calendar day this week.`,
      icon: CalendarDays,
    },
    {
      label: "This month",
      value: formatMoney(monthTotal, currency),
      detail: "All recorded expenses in the current calendar month.",
      icon: CalendarRange,
    },
    {
      label: "Days left",
      value: survival.status === "active" ? String(displayDaysLeft) : "—",
      detail:
        survival.status === "active" && survival.endDate
          ? `Balance must last through ${format(survival.endDate, "MMMM d")}.`
          : "Set a balance end date to start a spending window.",
      icon: Hourglass,
      tone:
        survival.status === "active" && displayDaysLeft <= 3
          ? "warn"
          : "default",
    },
  ];

  if (nextLoan) {
    metrics.push({
      label: "Next loan payment",
      value: formatShortAmount(nextLoan.amount),
      detail: `Due ${format(new Date(`${nextLoan.dueDate}T12:00:00`), "MMMM d")}.`,
      icon: Landmark,
      tone: "warn",
    });
  }
  if (nextWish) {
    metrics.push({
      label: `Saving for ${wishLabel(nextWish)}`,
      value: formatShortAmount(nextWish.amount),
      detail: leftoverAdvice?.leftoverCovers
        ? "Your available leftover covers this goal."
        : leftoverAdvice?.daysToCover != null
          ? `About ${pluralDays(leftoverAdvice.daysToCover)} away at the current pace.`
          : "Tracked savings goal.",
      icon: Gift,
    });
  }

  const overviewNotice =
    survival.status === "awaiting_balance" ? (
      <>
        This balance window has ended. Add a new current balance in{" "}
        <Link
          to="/$module/$"
          params={{ module: "spend", _splat: "settings" }}
          className="text-link"
        >
          Settings
        </Link>
        .
      </>
    ) : survival.status === "no_setup" ? (
      <>
        Add a current balance or default daily amount in{" "}
        <Link
          to="/$module/$"
          params={{ module: "spend", _splat: "settings" }}
          className="text-link"
        >
          Settings
        </Link>
        .
      </>
    ) : null;

  return (
    <div className={`page${isForeseeMode ? " foresee-mode" : ""}`}>
      <header className="page-header">
        <div>
          <p className="eyebrow">
            {format(viewDate, "EEEE, MMMM d")}
            {isForeseeMode ? " · no-spend forecast" : ""}
          </p>
          <h1>{isForeseeMode ? "Projected pace" : "Make today count."}</h1>
          <p className="v2-page-description">
            Your money, a little more intentional.
          </p>
        </div>
        <div className="page-header-actions">
          <FinanceOverviewLink />
          <SpendToggles compact />
          <RefreshBalanceButton />
          <button
            type="button"
            className="btn primary v2-add-expense"
            onClick={() => setExpenseOpen(true)}
          >
            <Plus size={17} /> Add expense
          </button>
        </div>
      </header>

      {foreseePoints.length > 1 && (
        <ForeseeSlider
          points={foreseePoints}
          value={selectedForeseeDay}
          onChange={setForeseeDay}
        />
      )}

      <SavingsReminders />
      <TrackingPausedBanner />
      <BalanceHero
        bankBalance={bankBalance}
        remaining={survival.status === "active" ? displayRemaining : null}
        spent={survival.spentThisCycle}
        total={survival.spendable}
        daysLeft={displayDaysLeft}
        today={isForeseeMode ? displayAverage : todayTotal}
        dailyLimit={isForeseeMode ? dailyPlan : dailyLimit}
        cashDeficit={foreseePoint?.cashDeficit}
        safe={afterBills}
        currency={currency}
        forecast={isForeseeMode}
      />

      {balanceComparison && (
        <BalanceComparisonCard comparison={balanceComparison} currency={currency} />
      )}

      {isForeseeMode && foreseePoint && (
        <div className="foresee-mode-banner" role="status">
          <span>
            <strong>Foresee mode is on</strong> · Showing the page as of{" "}
            {foreseePoint.label}, assuming no new spending.
            {foreseePoint.cashDeficit > 0
              ? ` Cash is still ${formatMoney(foreseePoint.cashDeficit, currency)} short of funding future planned days.`
              : " Leftover keeps future planned days funded and cannot exceed your remaining cash."}
          </span>
          <button type="button" onClick={() => setForeseeDay(1)}>
            <RotateCcw size={14} aria-hidden="true" />
            Reset
          </button>
        </div>
      )}

      <OverviewCard
        metrics={metrics.filter(
          (m) =>
            ![
              "Spent today",
              "Projected daily average",
              "Can spend",
              "Spendable after commitments",
              "Remaining balance",
            ].includes(m.label),
        )}
        forecast={isForeseeMode}
        notice={overviewNotice}
        action={
          openReset && !isForeseeMode ? (
            <>
              <button type="button" className="btn ghost" onClick={openReset}>
                Reset window
              </button>
              {appData && canRestoreSpendWindow(appData) && (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={restoreWindow.isPending || resetWindow.isPending}
                  title="Count spending from the beginning of the cycle through the same end date"
                  onClick={() => { void restoreWindow.mutateAsync(); }}
                >
                  {restoreWindow.isPending ? "Restoring…" : "Restore full cycle"}
                </button>
              )}
            </>
          ) : undefined
        }
      />

      {!isForeseeMode && (
        <PaceBanner
          daysLeft={survival.status === "active" ? survival.daysLeft : undefined}
          todaySpend={todayTotal}
          dailyLimit={dailyLimit}
          pace={pace}
          buffer={buffer}
          currency={currency}
          muteWarnings={muteWarnings}
          needsSetup={needsSetup}
          onResetWindow={openReset}
        />
      )}

      {(bills.next ||
        pendingLoans.length > 0 ||
        pendingWishes.length > 0) && (
        <div className="v2-section-title">
          <div>
            <p className="v2-eyebrow">LOOKING AHEAD</p>
            <h2>Your commitments & goals</h2>
          </div>
          <span>A place for every priority</span>
        </div>
      )}
      <div className="dashboard-card-stack">
        <DataBoundary source={subscriptionsStore} label="Loading bills…" compact>
          {estimatesLoading ? <DataLoading label="Loading bill estimates…" compact /> : <BillSpendCard advice={bills} />}
        </DataBoundary>
        <LoanCard
          loans={pendingLoans}
          currency={currency}
          now={viewDate}
          dailyPace={
            survival.status === "active" && displaySurvival > 0
              ? displaySurvival
              : hasHardLimit
                ? dailyLimit
                : undefined
          }
          leftover={afterBills ?? undefined}
        />
        {pendingLoans.length === 0 && pendingWishes.length > 0 && (
          <WishCard
            wishes={pendingWishes}
            currency={currency}
            leftover={afterBills ?? undefined}
            dailyPlan={
              buffer && buffer.dailyPlan > 0 ? buffer.dailyPlan : undefined
            }
          />
        )}
      </div>

      <SpendingActivity
        expenses={expenses}
        currency={currency}
        dailyLimit={dailyLimit}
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
      <AddExpenseDialog open={expenseOpen} onOpenChange={setExpenseOpen} />
    </div>
  );
}
