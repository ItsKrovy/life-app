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
        "Next Bill: ${it.name} on $date - ${it.amount?.let { amount -> Money.format(amount, "MNT") } ?: "Estimate unavailable"}"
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
        val unfunded = advice.marked.filter { (it.shortfall ?: 0.0) > 0 }
        val missed = unfunded.firstOrNull { it.achievableByDue == false }
        return when {
            advice.shortfall == null || advice.marked.size != advice.markedCount || advice.marked.any { it.coverage == "unknown" } ->
                "$whenDue. Update your MNT spending balance and FX estimates to check coverage."
            advice.shortfall == 0.0 -> "$whenDue. ${Money.format(advice.spendableAfterBills ?: advice.safeToSpend ?: 0.0, "MNT")} spendable after marked bills."
            missed != null -> "${missed.name}: Short by ${Money.format(advice.shortfall, "MNT")} across bill commitments; the current zero-spend pace cannot fund every deadline within the recorded funding window."
            advice.zeroSpendDays != null && unfunded.isNotEmpty() && unfunded.all { it.achievableByDue == true } && advice.fundingEnd != null ->
                "$whenDue. ${advice.zeroSpendDays} zero-spend day${if (advice.zeroSpendDays == 1) "" else "s"} will cover all marked bills by their deadlines, assuming a constant daily plan and no additional discretionary spending through ${advice.fundingEnd}."
            advice.dailyPlan == null || advice.dailyPlan <= 0.0 -> "Bill commitments are short by ${Money.format(advice.shortfall, "MNT")}. Set a daily spending plan to estimate recovery time."
            else -> "Recovery coverage is unknown. Set an active balance and cycle end to establish the funding window; future income is not assumed."
        }
    }
}
