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

    fun warning(advice: BillAdvice?): String? {
        if (advice == null || advice.dueSoonCount == 0) return null
        val whenDue = if (advice.overdueCount > 0) "You have overdue bills" else "Your bill${if (advice.dueSoonCount > 1) "s are" else " is"} due soon"
        return when {
            advice.shortfall == null -> "$whenDue. Update your MNT spending balance to check coverage."
            advice.shortfall > 0 -> "$whenDue. Leftover money won't cover ${Money.format(advice.dueSoonTotal, "MNT")}; short by ${Money.format(advice.shortfall, "MNT")}."
            else -> "Set aside ${Money.format(advice.dueSoonTotal, "MNT")} for bills due within 7 days. ${Money.format(advice.safeToSpend ?: 0.0, "MNT")} safe to spend."
        }
    }
}
