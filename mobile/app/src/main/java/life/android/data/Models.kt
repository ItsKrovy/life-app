package life.android.data

import kotlinx.serialization.Serializable

/** Root snapshot from GET /api/kotlin and Pusher `expense-added`. Names match JSON. */
@Serializable
data class MobileSnapshot(
    val ok: Boolean,
    val version: Int,
    val generatedAt: String,
    val currency: String,
    val spend: SpendSnapshot,
    val savings: SavingsSnapshot? = null,
    val addedExpenses: List<Expense> = emptyList(),
    val latestExpense: Expense? = null,
    val realtime: RealtimeConfig = RealtimeConfig(),
    val timeZone: String? = null,
    val calendarDate: String? = null,
    val actionLog: ActionLogSnapshot = ActionLogSnapshot(),
    val bills: BillsSnapshot? = null,
    val heater: HeaterSchedule? = null,
    val salaryLogs: SalaryLogsSnapshot? = null,
    val steamWishlist: SteamWishlist? = null,
    val electricity: ElectricityMeter? = null,
)

@Serializable
data class ElectricityMeter(val startedOn: String? = null, val latestReading: String? = null)

@Serializable
data class SalaryLogsSnapshot(
    val entries: List<SalaryLogEntry>,
    val totals: SalaryLogTotals,
)

@Serializable
data class SalaryLogEntry(
    val id: String,
    val month: String,
    val grossUsd: Double,
    val estimatedUsd: Double,
    val estimatedMnt: Double? = null,
    val receivedMnt: Double? = null,
)

@Serializable
data class SalaryLogTotals(
    val receivedMnt: Double,
    val averageMnt: Double? = null,
    val months: Int,
    val pending: Int,
)

@Serializable
data class ActionLogAmounts(
    val amount: Double? = null,
    val balance: Double? = null,
    val spent: Double? = null,
    val saved: Double? = null,
    val selfTax: Double? = null,
    val spendable: Double? = null,
    val dailyLimit: Double? = null,
    val remaining: Double? = null,
    val keep: Double? = null,
    val accrued: Double? = null,
)

@Serializable
data class ActionLogEntry(
    val id: String,
    val at: String,
    val type: String,
    val source: String = "ui",
    val cycleId: String? = null,
    val title: String,
    val detail: String? = null,
    val amounts: ActionLogAmounts? = null,
)

@Serializable
data class ActionLogSnapshot(
    val updatedAt: String = "",
    val currentCycleId: String? = null,
    val entries: List<ActionLogEntry> = emptyList(),
)

data class ActionLogGroup(
    val id: String,
    val kind: String,
    val live: Boolean,
    val label: String,
    val amounts: ActionLogAmounts,
    val entries: List<ActionLogEntry>,
)

@Serializable
data class RefreshBalanceEvent(
    val sender: String = "",
    val requestedAt: String = "",
)

@Serializable
data class RealtimeConfig(
    val enabled: Boolean = false,
    val key: String? = null,
    val cluster: String? = null,
    val channel: String = "spend",
    val event: String = "expense-added",
    val refreshEvent: String = "refresh-balance",
)

@Serializable
data class ErrorBody(
    val error: String? = null,
)

@Serializable
data class Bet(
    val odds: Double,
    val status: String,
    val updatedAt: String,
)

@Serializable
data class Expense(
    val id: String,
    val amount: Double,
    val category: String,
    val note: String = "",
    val date: String,
    val createdAt: String,
    val kind: String? = null,
    val revenueEntryId: String? = null,
    val taxedAmount: Double? = null,
    val smsKey: String? = null,
    val bet: Bet? = null,
    val refundedAt: String? = null,
    val refundedTax: Double? = null,
    val refundAmount: Double? = null,
    val refundReceivedOn: String? = null,
    val refundUpdatedAt: String? = null,
    val bank: BankTransaction? = null,
    val bankOnly: Boolean = false,
    val bankCategorized: Boolean = false,
    val betIncome: Boolean = false,
    val differentSource: Boolean = false,
    val refundPartnerId: String? = null,
)

@Serializable
data class BankTransaction(
    val id: String,
    val direction: String,
    val amount: Double,
    val balance: Double,
    val date: String,
    val occurredAt: String,
    val recordedAt: String,
    val note: String = "",
    val missingAmount: Double? = null,
)

@Serializable
data class CategoryInfo(
    val id: String,
    val label: String,
    val emoji: String,
    val color: String,
)

@Serializable
data class Leftover(
    val amount: Double,
    val expected: Double,
    val spent: Double,
    val daysElapsed: Int,
    val dailyPlan: Double,
    val cashDeficit: Double = 0.0,
)

@Serializable
data class Pace(
    val start: String? = null,
    val end: String = "",
    val days: Int = 0,
    val total: Double = 0.0,
    val average: Double = 0.0,
    val allowed: Double = 0.0,
    val overBudget: Double = 0.0,
)

@Serializable
data class CycleUsage(
    val spent: Double,
    val savings: Double,
    val loanPayments: Double,
    val bills: Double,
    val used: Double,
    val total: Double,
    val percent: Int? = null,
)

@Serializable
data class Survival(
    val status: String = "no_setup",
    val payday: Int = 0,
    val setupMode: String? = null,
    val entry: RevenueEntry? = null,
    val cycleStart: String? = null,
    val endDate: String? = null,
    val nextPayday: String? = null,
    val cycleDays: Int = 0,
    val daysLeft: Int = 0,
    val balance: Double = 0.0,
    val revenue: Double = 0.0,
    val spentThisCycle: Double = 0.0,
    val remaining: Double = 0.0,
    val dailySurvival: Double = 0.0,
    val baselineDaily: Double = 0.0,
    val awaitingBalance: Boolean = false,
    val awaitingRevenue: Boolean = false,
    val saveThisMonth: Boolean = false,
    val savePercent: Double = 0.0,
    val savingsReserved: Double = 0.0,
    val spendable: Double = 0.0,
    // Full snapshots only. The older spending plan cannot reconstruct transfers.
    val usage: CycleUsage? = null,
)

@Serializable
data class RevenueEntry(
    val id: String,
    val amount: Double,
    val receivedOn: String,
    val createdAt: String,
    val income: Double? = null,
)

@Serializable
data class RevenueConfig(
    val payday: Int = 0,
    val entries: List<RevenueEntry> = emptyList(),
    val endDate: String? = null,
    val spendFrom: String? = null,
    val setupMode: String? = null,
    val saveThisMonth: Boolean? = null,
    val savePercent: Double? = null,
    val saveMinAmount: Double? = null,
    val selfTaxDeducted: Double? = null,
)

@Serializable
data class Budget(
    val dailyLimit: Double = 0.0,
    val monthlyLimit: Double? = null,
    val updatedAt: String = "",
)

@Serializable
data class AppSettings(
    val currency: String = "MNT",
    val smsSender: String? = null,
)

@Serializable
data class Loan(
    val id: String,
    val amount: Double,
    val dueDate: String,
    val note: String = "",
    val createdAt: String,
    val paidAt: String? = null,
    val reminderDays: Int? = 7,
    val payments: List<LoanPayment> = emptyList(),
)

@Serializable
data class LoanPayment(
    val id: String,
    val amount: Double,
    val date: String,
    val expenseId: String? = null,
)

@Serializable
data class LoanOverview(
    val outstanding: Double,
    val paid: Double,
    val dueSoonAmount: Double,
    val overdueCount: Int,
    val remainingAfterLoans: Double? = null,
)

@Serializable
data class LoanAdvice(
    val id: String,
    val amount: Double,
    val dueDate: String,
    val note: String = "",
    val daysUntil: Int = 0,
    val daysLeft: Int = 1,
    val dailySetAside: Double = 0.0,
    val suggestedDaily: Double? = null,
    val leftoverCovers: Boolean = false,
    val leftover: Double? = null,
    val urgency: String = "later",
    val tone: String = "neutral",
)

@Serializable
data class LoansSnapshot(
    val all: List<Loan> = emptyList(),
    val pending: List<Loan> = emptyList(),
    val next: Loan? = null,
    val pausedWishes: Boolean = false,
    val advice: List<LoanAdvice> = emptyList(),
    val overview: LoanOverview? = null,
)

@Serializable
data class Wish(
    val id: String,
    val name: String,
    val amount: Double,
    val createdAt: String,
    val boughtAt: String? = null,
)

@Serializable
data class WishAdvice(
    val id: String,
    val name: String,
    val amount: Double,
    val leftover: Double? = null,
    val leftoverCovers: Boolean = false,
    val stillNeeded: Double = 0.0,
    val dailyPlan: Double? = null,
    val daysToCover: Int? = null,
)

@Serializable
data class WishesSnapshot(
    val all: List<Wish> = emptyList(),
    val pending: List<Wish> = emptyList(),
    val next: Wish? = null,
    val paused: Boolean = false,
    val advice: WishAdvice? = null,
)

@Serializable
data class CategoryBreakdown(
    val category: String,
    val total: Double,
    val label: String = "",
    val emoji: String = "",
    val color: String = "",
)

@Serializable
data class DailyPoint(
    val date: String,
    val label: String = "",
    val total: Double = 0.0,
    val limit: Double = 0.0,
)

@Serializable
data class ForeseeDay(
    val day: Int = 1,
    val date: String = "",
    val label: String = "",
    val averageDaily: Double = 0.0,
    val averagedOver: Int = 0,
    val underLimit: Boolean = true,
    val remaining: Double = 0.0,
    val leftover: Double = 0.0,
    val daysLeft: Int = 0,
    val dailySurvival: Double = 0.0,
    val cashDeficit: Double = 0.0,
)

@Serializable
data class ArchiveSummary(
    val id: String,
    val archivedAt: String,
    val expenseCount: Int = 0,
    val loanCount: Int = 0,
)

@Serializable
data class BalanceComparisonPoint(
    val status: String = "no_history",
    val date: String? = null,
    val monthEndAdjusted: Boolean = false,
    val cycleStart: String? = null,
    val cycleEnd: String? = null,
    val cycleDay: Int? = null,
    val balance: Double? = null,
    val gap: Double? = null,
    val zeroSpendDays: Int? = null,
    val exceedsCycle: Boolean = false,
    val source: String? = null,
    val observedOn: String? = null,
)

@Serializable
data class BalanceComparison(
    val today: String = "",
    val currentBalance: Double? = null,
    val dailyPlan: Double = 0.0,
    val fullDaysLeft: Int = 0,
    val sameDateLastMonth: BalanceComparisonPoint = BalanceComparisonPoint(),
    val previousCycleDay: BalanceComparisonPoint = BalanceComparisonPoint(),
    val basis: String? = null,
    val currentObservedOn: String? = null,
)

@Serializable
data class BettingSummary(
    val bets: List<Expense> = emptyList(),
    val pending: List<Expense> = emptyList(),
    val wins: Int = 0,
    val lossesCount: Int = 0,
    val winRate: Double? = null,
    val staked: Double = 0.0,
    val atRisk: Double = 0.0,
    val expectedReturns: Double = 0.0,
    val profit: Double = 0.0,
    val losses: Double = 0.0,
    val net: Double = 0.0,
)

@Serializable
data class BankSwitchStatus(
    val status: String,
    val sender: String,
    val incoming: SwitchReceipt? = null,
    val outgoing: SwitchReceipt? = null,
    val id: String = "",
    val startedAt: String = "",
    val expiresAt: String = "",
    val transfer: Double = 0.0,
    val tdb: Double = 0.0,
    val correction: SwitchCorrection? = null,
)

@Serializable
data class SwitchCorrection(
    val transfer: Double,
    val tdbHeld: Double,
    val id: String? = null,
    val receiptMinute: String? = null,
)

@Serializable
data class SwitchReceipt(val amount: Double)

@Serializable
data class SpendSnapshot(
    val bankSwitch: BankSwitchStatus? = null,
    val betting: BettingSummary? = null,
    val billAdvice: BillAdvice? = null,
    val pauseSavingsAmount: Double = 0.0,
    val updatedAt: String = "",
    val currency: String = "MNT",
    val dailyLimit: Double = 0.0,
    val trackingEnabled: Boolean = true,
    val hasHardLimit: Boolean = false,
    val effectiveSoftCap: Double = 0.0,
    val monthlyCap: Double = 0.0,
    val muteWarnings: Boolean = false,
    val needsSetup: Boolean = false,
    val todayTotal: Double = 0.0,
    val weekTotal: Double = 0.0,
    val monthTotal: Double = 0.0,
    val lastMonthTotal: Double = 0.0,
    val monthOverMonthChange: Double? = null,
    val projectedMonthSpend: Double = 0.0,
    val dailyAverage30: Double = 0.0,
    val daysTracked: Int = 0,
    val streak: Int = 0,
    val canSpend: Double? = null,
    val todayCovered: Boolean = false,
    val recoveryDays: Int? = null,
    val todayLeft: Double? = null,
    val leftover: Leftover? = null,
    val pace: Pace = Pace(),
    val missingAmounts: Double = 0.0,
    val categoryBreakdown: List<CategoryBreakdown> = emptyList(),
    val dailySeries: List<DailyPoint> = emptyList(),
    val biggestExpenseThisMonth: Expense? = null,
    val latestExpense: Expense? = null,
    val categories: List<CategoryInfo> = emptyList(),
    val survival: Survival = Survival(),
    // Full GET only; compact expense events clear this until the document refresh.
    val balanceComparison: BalanceComparison? = null,
    val loans: LoansSnapshot = LoansSnapshot(),
    val wishes: WishesSnapshot = WishesSnapshot(),
    val budget: Budget = Budget(),
    val settings: AppSettings = AppSettings(),
    val revenue: RevenueConfig = RevenueConfig(),
    val expenses: List<Expense> = emptyList(),
    val transactions: List<Expense> = emptyList(),
    val seenSmsKeys: List<String> = emptyList(),
    val archives: List<ArchiveSummary> = emptyList(),
    val foresee: List<ForeseeDay> = emptyList(),
)

@Serializable
data class DepositLogEntry(
    val id: String,
    val amount: Double,
    val date: String,
    val note: String? = null,
    val source: String? = null,
    val sourceId: String? = null,
)

@Serializable
data class ForeseeScenario(
    val id: String,
    val name: String,
    val type: String,
    val amount: Double,
    val startDate: String? = null,
    val createdAt: String,
    val applied: Boolean? = null,
)

@Serializable
data class GoalSavingsAccount(
    val id: String,
    val name: String,
    val balance: Double = 0.0,
    val targetAmount: Double? = null,
    val targetDate: String? = null,
) {
    companion object {
        const val EMERGENCY_FUND_ID = "emergency-fund"
    }
}

@Serializable
data class GoalSavingsAllocation(
    val accountId: String,
    val name: String,
    val amount: Double,
    val reason: String = "",
)

@Serializable
data class GoalSavingsRetirementDeadline(
    val age: Int,
    val targetDate: String,
    val timeRemaining: String? = null,
)

@Serializable
data class GoalSavingsRetirementImpact(
    val balanceWithoutTransfer: Double,
    val balanceWithTransfer: Double,
)

@Serializable
data class GoalSavingsPlan(
    val id: String,
    val startDate: String,
    val endDate: String,
    val summary: String = "",
    val allocations: List<GoalSavingsAllocation> = emptyList(),
    val retirementDeadline: GoalSavingsRetirementDeadline? = null,
    val retirementImpact: GoalSavingsRetirementImpact? = null,
)

@Serializable
data class GoalSavingsSnapshot(
    val retirementName: String = "Retirement",
    val accounts: List<GoalSavingsAccount> = emptyList(),
    val currentPlan: GoalSavingsPlan? = null,
    val retirementDeadline: GoalSavingsRetirementDeadline? = null,
)

@Serializable
data class SavingsSnapshot(
    val goals: GoalSavingsSnapshot? = null,
    val balance: Double = 0.0,
    val birthday: String = "",
    val annualRate: Double = 0.0,
    val baseRate: Double = 0.0,
    val effectiveRate: Double = 0.0,
    val taxRate: Double = 0.0,
    val inflationRate: Double = 0.0,
    val assumeBonus: Boolean = false,
    val monthlyContribution: Double = 0.0,
    val contributionStartDate: String? = null,
    val contributionEndDate: String? = null,
    val termMonths: Int = 0,
    val termStartDate: String? = null,
    val productId: String = "",
    val productName: String = "",
    val targetRetirementAge: Int = 0,
    val totalInterestEarned: Double = 0.0,
    val withInflation: Boolean = false,
    val dailyInterest: Double = 0.0,
    val monthlyGrossInterest: Double = 0.0,
    val monthlyNetInterest: Double = 0.0,
    val accruedThrough: String = "",
    val accrualComplete: Boolean = false,
    val accrualUnknownReason: String? = null,
    val estimatedInterestTax: Double? = null,
    val projectedMonthEndInterest: Double? = null,
    val interestCredited: Double = 0.0,
    val depositHistory: List<DepositLogEntry> = emptyList(),
    val foreseeScenarios: List<ForeseeScenario> = emptyList(),
)

val FALLBACK_CATEGORIES: List<CategoryInfo> = listOf(
    CategoryInfo("food", "Food & Drink", "🍔", "#f97316"),
    CategoryInfo("transport", "Transport", "🚗", "#3b82f6"),
    CategoryInfo("shopping", "Shopping", "🛍️", "#ec4899"),
    CategoryInfo("bills", "Bills", "📄", "#8b5cf6"),
    CategoryInfo("entertainment", "Fun", "🎬", "#14b8a6"),
    CategoryInfo("health", "Health", "💊", "#ef4444"),
    CategoryInfo("savings", "Savings", "🏦", "#22c55e"),
    CategoryInfo("self_tax", "Self-tax", "⚡", "#f59e0b"),
    CategoryInfo("other", "Other", "📦", "#64748b"),
)

fun List<CategoryInfo>.findCategory(id: String): CategoryInfo {
    val catalog = if (isEmpty()) FALLBACK_CATEGORIES else this
    return catalog.find { it.id == id } ?: FALLBACK_CATEGORIES.find { it.id == id }
        ?: CategoryInfo(id, id.replace('_', ' '), "📦", "#64748b")
}

fun MobileSnapshot.allExpenseIds(): Set<String> {
    val ids = LinkedHashSet<String>()
    spend.expenses.forEach { ids += it.id }
    addedExpenses.forEach { ids += it.id }
    latestExpense?.let { ids += it.id }
    spend.latestExpense?.let { ids += it.id }
    return ids
}

fun MobileSnapshot.smsKeys(): Set<String> {
    val keys = LinkedHashSet<String>()
    fun add(expense: Expense?) {
        val key = expense?.smsKey?.takeIf { it.isNotBlank() } ?: return
        keys += key
    }
    spend.expenses.forEach { add(it) }
    addedExpenses.forEach { add(it) }
    add(latestExpense)
    add(spend.latestExpense)
    return keys
}

fun MobileSnapshot.expenseById(id: String): Expense? {
    addedExpenses.find { it.id == id }?.let { return it }
    latestExpense?.takeIf { it.id == id }?.let { return it }
    spend.latestExpense?.takeIf { it.id == id }?.let { return it }
    return spend.expenses.find { it.id == id }
}

@Serializable
data class BillSummary(
    val id: String,
    val name: String,
    val amount: Double?,
    val nextDue: String,
    val periodStart: String? = null,
    val periodEnd: String? = null,
    val estimatedAt: String? = null,
)

@Serializable
data class MarkedBillAdvice(
    val id: String,
    val name: String,
    val amount: Double?,
    val nextDue: String,
    val daysUntil: Int = 0,
    val allocated: Double? = null,
    val shortfall: Double? = null,
    val zeroSpendDays: Int? = null,
    val achievableByDue: Boolean? = null,
    val coverage: String = "unknown",
    val periodStart: String? = null,
    val periodEnd: String? = null,
    val occurrenceId: String? = null,
    val inReservedFund: Boolean = false,
)

@Serializable
data class ReservedFund(
    val status: String = "no_cycle",
    val cycleStart: String? = null,
    val cycleEnd: String? = null,
    val occurrenceCount: Int = 0,
    val required: Double? = null,
    val funded: Double? = null,
    val shortfall: Double? = null,
    val drawn: Double? = null,
    val additionalCommitments: Double? = null,
)

@Serializable
data class FxStatus(
    val lastSuccessfulRefreshAt: String? = null,
    val isStale: Boolean = false,
    val staleDays: Int = 0,
)

@Serializable
data class BillAdvice(
    val asOf: String,
    val through: String,
    val next: BillSummary? = null,
    val dueSoonTotal: Double? = 0.0,
    val dueSoonCount: Int = 0,
    val overdueCount: Int = 0,
    val leftover: Double? = null,
    val shortfall: Double? = null,
    val safeToSpend: Double? = null,
    val marked: List<MarkedBillAdvice> = emptyList(),
    val markedCount: Int = 0,
    val markedTotal: Double? = null,
    val rawLeftover: Double? = null,
    val spendableAfterBills: Double? = null,
    val zeroSpendDays: Int? = null,
    val dailyPlan: Double? = null,
    val fxStatus: FxStatus? = null,
    val fundingEnd: String? = null,
    val fundingDays: Int? = null,
    val reservedFund: ReservedFund? = null,
)

@Serializable
data class BillDiscount(
    val percent: Double,
    val startsOn: String,
    val endsOn: String,
)

@Serializable
data class ScheduledBill(
    val id: String,
    val name: String,
    val amount: Double,
    val nextDue: String,
    val frequency: String = "monthly",
    val anchorDay: Int = 1,
    val coverFromLeftoverDue: String? = null,
    val periodStart: String? = null,
    val periodEnd: String? = null,
    val baseAmount: Double? = null,
    val discountedAmount: Double? = null,
    val discount: BillDiscount? = null,
    val estimatedAt: String? = null,
    val currency: String = "MNT",
)

@Serializable
data class BillsSnapshot(
    val updatedAt: String = "",
    val items: List<ScheduledBill> = emptyList(),
    val fxStatus: FxStatus? = null,
    val hourlyForecasts: List<ScheduledBill> = emptyList(),
)
