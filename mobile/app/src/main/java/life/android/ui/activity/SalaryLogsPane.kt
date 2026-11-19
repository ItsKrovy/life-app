package life.android.ui.activity

import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale
import life.android.data.Money
import life.android.data.SalaryLogsSnapshot
import life.android.ui.components.LifeCard
import life.android.ui.components.MoneyText
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

private val monthFormat = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.US)
private fun mnt(amount: Double) = Money.format(amount, precise = true)
private fun usd(amount: Double) = Money.format(amount, "USD", precise = true)

fun LazyListScope.salaryLogItems(logs: SalaryLogsSnapshot?, onManage: () -> Unit) {
    item {
        OutlinedButton(onClick = onManage) { Text("Manage salary logs on web") }
    }
    if (logs == null || logs.entries.isEmpty()) {
        item { Muted(if (logs == null) "Salary logs unavailable." else "No salary entries yet.") }
        return
    }
    item {
        LifeCard {
            Muted("Total received")
            MoneyText(mnt(logs.totals.receivedMnt), size = 24.sp)
            val average = logs.totals.averageMnt?.let(::mnt) ?: "—"
            Muted("Average per paid month · $average")
            Muted("${logs.totals.months} paid months · ${logs.totals.pending} awaiting pay")
        }
    }
    items(logs.entries.sortedByDescending { it.month }, key = { it.id }) { entry ->
        LifeCard {
            Text(YearMonth.parse(entry.month).format(monthFormat), color = lifeColors.text, fontWeight = FontWeight.SemiBold)
            Muted("Gross earnings · ${usd(entry.grossUsd)}")
            val estimate = listOfNotNull(usd(entry.estimatedUsd), entry.estimatedMnt?.let(::mnt)).joinToString(" · ")
            Muted("Estimated take-home · $estimate")
            Muted(entry.receivedMnt?.let { "Received · ${mnt(it)} · Locked" } ?: "Awaiting pay")
        }
    }
}
