package life.android.data

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

object BillCopy {
    fun fxWarning(status: FxStatus?): String? = when {
        status == null -> null
        status.lastSuccessfulRefreshAt == null -> "Exchange rates unavailable. Foreign bill estimates are unavailable."
        status.isStale -> "Exchange rates · Last Updated: ${status.staleDays} day${if (status.staleDays == 1) "" else "s"} ago"
        else -> null
    }

    fun nextLine(advice: BillAdvice?): String? = advice?.next?.let {
        val date = runCatching { LocalDate.parse(it.nextDue).format(DateTimeFormatter.ofPattern("MMM d", Locale.ENGLISH)) }.getOrDefault(it.nextDue)
        "Next Bill: ${it.name} on $date - ${Money.format(it.amount, "MNT")}"
    }

    fun periodLine(start: String?, end: String?): String? {
        val startDate = start?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return null
        val endDate = end?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return null
        val format = DateTimeFormatter.ofPattern("MMM d", Locale.ENGLISH)
        val left = startDate.format(format)
        val right = endDate.format(format)
        return if (startDate.year == endDate.year) "Covers $left – $right, ${endDate.year}"
        else "Covers $left, ${startDate.year} – $right, ${endDate.year}"
    }

    fun warning(advice: BillAdvice?): String? {
        if (advice == null || advice.markedCount == 0) return null
        val first = advice.marked.firstOrNull()
        val whenDue = when (first?.daysUntil) {
            null -> "Your marked bill"
            in Int.MIN_VALUE..-1 -> "Your marked bill is overdue"
            0 -> "Your marked bill is due today"
            1 -> "Your marked bill is due tomorrow"
            else -> "Your marked bill is due in ${first.daysUntil} days"
        }
        return when {
            advice.shortfall == null -> "$whenDue. Update your MNT spending balance to check coverage."
            advice.shortfall > 0 && advice.zeroSpendDays != null && first?.achievableByDue == true -> "$whenDue. ${advice.zeroSpendDays} zero-spend day${if (advice.zeroSpendDays == 1) "" else "s"} will cover it."
            advice.shortfall > 0 -> "$whenDue. Short by ${Money.format(advice.shortfall, "MNT")}; the current zero-spend pace will not cover it in time."
            else -> "$whenDue. ${Money.format(advice.spendableAfterBills ?: advice.safeToSpend ?: 0.0, "MNT")} spendable after marked bills."
        }
    }
}
