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
import { mn } from "date-fns/locale/mn";
import { useState, useSyncExternalStore } from "react";
import { subscriptionsStore } from "@/modules/subscriptions/lib/store";
import { billAdvice } from "@/modules/subscriptions/lib/advice";
import { BillSpendCard } from "@/modules/subscriptions/spend-card";
import { ForeseeSlider } from "../components/ForeseeSlider";
import { FinanceOverviewLink } from "@/modules/ai/finance-overview-link";
import { AddExpenseDialog } from "../components/AddExpenseDialog";
import { BetPauseLink } from "./pause";
import { pauseSavingsBillAdvice, pendingPauseSavings } from "../lib/pause-savings";
import { LoanCard } from "../components/LoanCard";
import { OverviewCard, type OverviewMetric } from "../components/OverviewCard";
import { PaceBanner } from "../components/PaceBanner";
import { RefreshBalanceButton } from "../components/RefreshBalanceButton";
import { ResetWindowDialog } from "../components/ResetWindowDialog";
import { SpendToggles, TrackingPausedBanner } from "../components/SpendToggles";
import { WishCard } from "../components/WishCard";
import {
  useAppData,
  useLoans,
  useResetSpendWindow,
  useRestoreSpendWindow,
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

export function DashboardPage() {
  const { data: appData } = useAppData();
  const { expenses, budget, settings, revenue: revenueConfig, bankTransactions } = appData;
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

  const survival = survivalWithBillHold(appData, now, subscriptions);
  const dailyLimit = survival.status === "active"
    ? Math.max(0, survival.dailySurvival)
    : Math.max(0, budget?.dailyLimit ?? 0);
  const hasHardLimit = survival.status === "active" || dailyLimit > 0;
  const muteWarnings = survival.awaitingBalance;
  const needsSetup = !hasHardLimit && survival.status !== "active";

  const windowExpenses = liveWindowExpenses(expenses, revenueConfig, survival.budgetReset, bankTransactions);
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

  const pauseSaving = pendingPauseSavings(appData)?.amount ?? 0;
  const bills = pauseSavingsBillAdvice(billAdvice(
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
  ), pauseSaving);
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
      label: "Бүртгэлгүй дүн",
      value: formatMoney(appData?.missingAmounts ?? 0, currency),
      detail: "8000 SMS сэрэмжлүүлгийн хязгаараас доогуур төлбөр, худалдан авалт зэрэг банкны тэнцвэрт олсон хуримтлагдаагүй хөнгөлөлтүүд. Цувралаар хадгалагдсан.",
      icon: CircleHelp,
    },
    {
      label: isForeseeMode ? "Өдөр тутмын дундаж төлөвлөгөө" : "Өнөөдрийн зарлага",
      value: formatMoney(isForeseeMode ? displayAverage : todayTotal, currency),
      detail: isForeseeMode
        ? `Дараагийн дундаж ${selectedForeseeDay - 1} no-spend day${selectedForeseeDay === 2 ? "" : "s"}.`
        : hasHardLimit
          ? `${formatMoney(Math.max(0, dailyLimit - todayTotal), currency)} өнөөгийн оршин тогтнох төсвийн доор хэвээр байна.`
          : "Өнөөдрийн бүртгэгдсэн зардал.",
      icon: Wallet,
      tone:
        !hasHardLimit || muteWarnings
          ? "default"
          : (isForeseeMode ? !foreseePoint?.underLimit : todayTotal > dailyLimit)
            ? "bad"
            : "good",
    },
    {
      label: "Нөөцөлсөн сан",
      value:
        bills.reservedFund.required === null
          ? "—"
          : formatMoney(bills.reservedFund.required, currency),
      detail:
        bills.reservedFund.status === "no_cycle"
          ? "Зайлшгүй төлбөрийн мөнгийг үлдэгдлээс нөөцлөхийн тулд төсвийн мөчлөг эхлүүлнэ үү."
          : bills.reservedFund.status === "incomplete"
            ? "Зарим зайлшгүй төлбөрийн дүн тодорхойгүй тул сангийн тооцоо дутуу байна."
            : bills.reservedFund.funded === null
              ? "Нөөцөлсөн дүнг тооцохын тулд энэ мөчлөгийн төгрөгийн үлдэгдлийг оруулна уу."
              : `${formatMoney(bills.reservedFund.funded, currency)} үлдэгдлээс нөөцөлсөн${(bills.reservedFund.drawn ?? 0) > 0 ? ` · ${formatMoney(bills.reservedFund.drawn ?? 0, currency)} сангаас татсан` : ""}${(bills.reservedFund.shortfall ?? 0) > 0 ? ` · ${formatMoney(bills.reservedFund.shortfall ?? 0, currency)} дутуу` : ""}.`,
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
        survival.status === "active" ? "Өдөрт амьд үлдэх" : "Өдрийн дундаж",
      value:
        survival.status === "active"
          ? formatMoney(Math.max(0, displaySurvival), currency)
          : formatMoney(displayAverage, currency),
      detail:
        survival.status === "active"
          ? `${formatMoney(displayRemaining, currency)} циклийн төсөвт бүхэлдээ ${pluralDays(displayDaysLeft)}.`
          : pace.days > 0
            ? `Дундаж түвшинд ${pluralDays(pace.days)}.`
            : "Зардлын хурд одоогоор тодорхойгүй байна.",
      icon: Scale,
      tone:
        survival.status === "active" && displayRemaining <= 0
          ? "bad"
          : "default",
    },
    {
      label: "Зорилго гарсны дараа зарцуулах боломжтой",
      value: afterBills === null ? "—" : formatMoney(afterBills, currency),
      detail:
        bills.markedCount > 0
          ? `${formatMoney(bills.markedTotal ?? 0, currency)} даяар үйлдсэн ${bills.markedCount} төлбөрийн тохиолдол${bills.markedCount === 1 ? "" : "s"}.`
          : isForeseeMode
            ? `Төсөөлж буй үлдэгдэл ${foreseePoint?.label}.`
            : "Хэрэглээгүй төлөвлөсөн зардал одоо бэлэн байна.",
      icon: HandCoins,
      tone: afterBills != null && afterBills > 0 ? "good" : "default",
    },
    {
      label: "Үлдсэн тэнцвэр",
      value:
        survival.status === "active"
          ? formatMoney(displayRemaining, currency)
          : "—",
      detail:
        survival.status === "active"
          ? `${formatMoney(survival.spentThisCycle, currency)} зарцуулсан ${formatMoney(survival.spendable, currency)} энэ цонх.`
          : "Үлдсэн цонхны хэмжээг хянахын тулд одоогийн тэнцлийг тохируулах.",
      icon: PiggyBank,
      tone:
        survival.status === "active" && displayRemaining <= 0
          ? "bad"
          : "default",
    },
    {
      label: "Энэ долоо хоног",
      value: formatMoney(weekTotal, currency),
      detail: `${formatMoney(weekTotal / 7, currency)} энэ долоо хоногийн календарь өдөрт.`,
      icon: CalendarDays,
    },
    {
      label: "Энэ сар",
      value: formatMoney(monthTotal, currency),
      detail: "Өнөөгийн тооллын сард бүртгэгдсэн бүх зардал.",
      icon: CalendarRange,
    },
    {
      label: "Үлдсэн хоног",
      value: survival.status === "active" ? String(displayDaysLeft) : "—",
      detail:
        survival.status === "active" && survival.endDate
          ? `Тогтвортой байдал үргэлжлэх ёстой ${format(survival.endDate, "M-'р' 'сарын' d")}.`
          : "Зардлын цонхыг эхлүүлэхээр тэнцлийн төгсгөлийн өдрийг тохируулах.",
      icon: Hourglass,
      tone:
        survival.status === "active" && displayDaysLeft <= 3
          ? "warn"
          : "default",
    },
  ];

  if (nextLoan) {
    metrics.push({
      label: "Дараагийн зээлийн төлбөр",
      value: formatShortAmount(nextLoan.amount),
      detail: `Төлөх хугацаа ${format(new Date(`${nextLoan.dueDate}T12:00:00`), "M-'р' 'сарын' d")}.`,
      icon: Landmark,
      tone: "warn",
    });
  }
  if (nextWish) {
    metrics.push({
      label: `Хуримтлуулж байгаа зүйл ${wishLabel(nextWish)}`,
      value: formatShortAmount(nextWish.amount),
      detail: leftoverAdvice?.leftoverCovers
        ? "Таны үлдсэн үлдэгдэл энэ зорилгыг хамардаг."
        : leftoverAdvice?.daysToCover != null
          ? `Тухай ${pluralDays(leftoverAdvice.daysToCover)} одоогийн хурдтайгаар холдоо.`
          : "Хадгаламжийн зорилтыг дагаж мөрдсөн.",
      icon: Gift,
    });
  }

  const overviewNotice =
    survival.status === "awaiting_balance" ? (
      <>
        Энэ тэнцлийн цонх дууссан. Шинэ одоогийн тэнцлийг нэмнэ үү{" "}
        <Link
          to="/$module/$"
          params={{ module: "spend", _splat: "settings" }}
          className="text-link"
        >
          Тохиргоо
        </Link>
        .
      </>
    ) : survival.status === "no_setup" ? (
      <>
        Одоогийн үлдэгдэл эсвэл гадаад өдөр тутмын хэмжээг нэмнэ үү{" "}
        <Link
          to="/$module/$"
          params={{ module: "spend", _splat: "settings" }}
          className="text-link"
        >
          Тохиргоо
        </Link>
        .
      </>
    ) : null;

  return (
    <div className={`page${isForeseeMode ? " foresee-mode" : ""}`}>
      <header className="page-header">
        <div>
          <p className="eyebrow">
            {format(viewDate, "M-'р' 'сарын' d, EEEE 'гараг'", { locale: mn })}
            {isForeseeMode ? " · зарцуулалтгүй урьдчилсан мэдээ" : ""}
          </p>
          <h1>{isForeseeMode ? "Зарлагын төсөөлөл" : "Зарлагын тойм"}</h1>
          <p className="v2-page-description">
            Таны мөнгө, арай илүү санаатай.
          </p>
        </div>
        <div className="page-header-actions">
          <BetPauseLink />
          <FinanceOverviewLink />
          <SpendToggles compact />
          <RefreshBalanceButton />
          <button
            type="button"
            className="btn primary v2-add-expense"
            onClick={() => setExpenseOpen(true)}
          >
            <Plus size={17} /> Зарлага нэмэх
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

      {pauseSaving > 0 && <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Хадгаламжид нөөцөлсөн · {formatMoney(pauseSaving, currency)}</span>
        <Link to="/$module/$" params={{ module: "spend", _splat: "pause" }} search={{ view: "savings" }} className="text-link">Харах</Link>
      </div>}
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
            <strong>Урьдчилан таамаглах режим нээгдсэн</strong> · Хуудсыг харуулж байна{" "}
            {foreseePoint.label}, шинэ зардал байхгүй гэж үзвэл.
            {foreseePoint.cashDeficit > 0
              ? ` Мөнгө хэвээр байна ${formatMoney(foreseePoint.cashDeficit, currency)} Ирээдүйн төлөвлөсөн өдрүүдэд санхүүжилт хангалтгүй байна.`
              : " Үлдсэн мөнгө нь ирээдүйн төлөвлөсөн өдрүүдэд санхүүжилтийг хадгалдаг бөгөөд үлдсэн бэлэн мөнгөөрөө давж чадахгүй."}
          </span>
          <button type="button" onClick={() => setForeseeDay(1)}>
            <RotateCcw size={14} aria-hidden="true" />
            Шинээр тохируулах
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
                Цонхныг буцаан тогтооно
              </button>
              {appData && canRestoreSpendWindow(appData) && (
                <button
                  type="button"
                  className="btn ghost"
                  disabled={restoreWindow.isPending || resetWindow.isPending}
                  title="Цувралын эхэн үеэс ижил төгсгөлөн хүртэлх зардлыг тоолно"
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
            <p className="v2-eyebrow">ИРЭХ ӨДРҮҮД</p>
            <h2>Таны үүрэг, зорилтууд</h2>
          </div>
          <span>Яам бүрд зориулсан газар</span>
        </div>
      )}
      <div className="dashboard-card-stack">
        <DataBoundary source={subscriptionsStore} label="Төлбөр тавих…" compact>
          {estimatesLoading ? <DataLoading label="Төлбөрийн тооцоо…" compact /> : <BillSpendCard advice={bills} />}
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
