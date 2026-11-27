package life.android.ui.activity

import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import java.time.YearMonth
import life.android.data.MONGOLIAN_LOCALE
import java.time.format.DateTimeFormatter
import life.android.data.Money
import life.android.data.SalaryLogsSnapshot
import life.android.ui.components.LifeCard
import life.android.ui.components.MoneyText
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

private val monthFormat = DateTimeFormatter.ofPattern("yyyy оны M-р сар", MONGOLIAN_LOCALE)
private fun mnt(amount: Double) = Money.format(amount, precise = true)
private fun usd(amount: Double) = Money.format(amount, "USD", precise = true)

fun LazyListScope.salaryLogItems(logs: SalaryLogsSnapshot?, onManage: () -> Unit) {
    item {
        OutlinedButton(onClick = onManage) { Text("Төлбөрийн бүртгэлийг вэб дээр удирдана") }
    }
    if (logs == null || logs.entries.isEmpty()) {
        item { Muted(if (logs == null) "Төлбөрийн бүртгэл байхгүй." else "Төлбөрийн бичиг байхгүй байна.") }
        return
    }
    item {
        LifeCard {
            Muted("Нийт хүлээн авсан")
            MoneyText(mnt(logs.totals.receivedMnt), size = 24.sp)
            val average = logs.totals.averageMnt?.let(::mnt) ?: "—"
            Muted("Сарын төлбөрт дундаж · ${average}")
            Muted("${logs.totals.months} төлсөн сарыг · ${logs.totals.pending} цалин хүлээж байна")
        }
    }
    items(logs.entries.sortedByDescending { it.month }, key = { it.id }) { entry ->
        LifeCard {
            Text(YearMonth.parse(entry.month).format(monthFormat), color = lifeColors.text, fontWeight = FontWeight.SemiBold)
            Muted("Ногоон орлого · ${usd(entry.grossUsd)}")
            val estimate = listOfNotNull(usd(entry.estimatedUsd), entry.estimatedMnt?.let(::mnt)).joinToString(" · ")
            Muted("Гэртээ авчрах тооцоо · ${estimate}")
            Muted(entry.receivedMnt?.let { "хүлээн авсан · ${mnt(it)} · Бүртгэгдсэн" } ?: "Төлбөрийг хүлээж байна")
        }
    }
}
