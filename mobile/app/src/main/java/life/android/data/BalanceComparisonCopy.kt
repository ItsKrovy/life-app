package life.android.data

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

object BalanceComparisonCopy {
    private val dayFormat = DateTimeFormatter.ofPattern("MMMM d, yyyy", Locale.US)

    fun date(value: String?): String = value?.let {
        runCatching { LocalDate.parse(it).format(dayFormat) }.getOrDefault(it)
    } ?: "—"

    fun fact(comparison: BalanceComparison, point: BalanceComparisonPoint, currency: String, cycle: Boolean): String {
        val balance = point.balance
        val current = comparison.currentBalance
        val gap = point.gap
        if (point.status != "available" || balance == null || current == null || gap == null) {
            return when (point.status) {
                "no_active_cycle" -> "Start a balance cycle to compare today with your history."
                "shorter_cycle" -> "The previous cycle ended before day ${point.cycleDay}. There is no matching cycle day to compare."
                "before_reset" -> "This date is before a planning-window reset. Its balance was not retained."
                else -> if (cycle) "No balance history for the matching day of a previous cycle yet."
                    else "No recorded bank balance for ${date(point.date)} yet."
            }
        }
        val relation = when {
            gap > 0 -> "higher than"
            gap < 0 -> "lower than"
            else -> "the same as"
        }
        val description = if (point.source == "bank") "Your last reported bank balance" else "Your estimated spending balance"
        return "$description on ${date(point.date)} was ${Money.format(balance, currency, point.source == "bank")}, which is $relation today’s ${Money.format(current, currency, comparison.basis == "bank")}."
    }

    fun potential(comparison: BalanceComparison, point: BalanceComparisonPoint, currency: String): String? {
        if (point.status != "available" || (point.gap ?: 0.0) <= 0) return null
        val days = point.zeroSpendDays ?: return "A zero-spend estimate needs a positive daily plan."
        val limit = if (point.exceedsCycle) " That exceeds the ${pluralDays(comparison.fullDaysLeft)} fully remaining in this cycle." else ""
        return "That gap equals about ${pluralDays(days)} of zero spending at your current ${Money.format(comparison.dailyPlan, currency)}/day plan.$limit Zero-spend days preserve cash; they don’t increase your current balance."
    }

    fun note(comparison: BalanceComparison): String = if (comparison.basis == "bank")
        "Bank-reported balances, saved from SMS and by the morning job. Today’s latest report: ${date(comparison.currentObservedOn)}. Transactions below your SMS threshold may be missing until the next balance report."
        else "Older spending balances are estimates reconstructed from saved cycles and can change with edits. Recorded bank history starts with new SMS; the morning job saves daily records."
}
