package life.android.ui.loans

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import life.android.data.Copy
import life.android.data.MobileSnapshot
import life.android.data.Money
import life.android.ui.components.LifeCard
import life.android.ui.components.MoneyText
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LoansScreen(snapshot: MobileSnapshot, refreshing: Boolean, onRefresh: () -> Unit, hubUrl: String) {
    val colors = lifeColors
    val loans = snapshot.spend.loans
    val currency = snapshot.currency
    val uriHandler = LocalUriHandler.current
    val advice = loans.advice.associateBy { it.id }
    val pending = loans.pending.associateBy { it.id }
    val outstanding = loans.overview?.outstanding ?: pending.values.sumOf { it.amount }
    PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text("Зээл", color = colors.text, fontSize = 28.sp, fontWeight = FontWeight.Bold)
            LifeCard {
                Muted("Зээлийн үлдэгдэл")
                MoneyText(Money.format(outstanding, currency), size = 30.sp)
                loans.overview?.let { overview ->
                    Muted("Ойрын төлөлт ${Money.format(overview.dueSoonAmount, currency)} · Хугацаа хэтэрсэн ${overview.overdueCount}")
                    Muted("Нийт төлсөн ${Money.format(overview.paid, currency)}")
                    overview.remainingAfterLoans?.let { remaining ->
                        Muted("Мөчлөгийн зээлд нөөцөлсний дараа ${Money.format(remaining, currency)}")
                    }
                }
                TextButton(onClick = { uriHandler.openUri(hubUrl.trimEnd('/') + "/loans") }) {
                    Text("Вэбээр зээл удирдах")
                }
            }
            if (loans.all.isEmpty()) Muted("Бүртгэсэн зээл алга.")
            loans.all.sortedWith(compareBy({ it.paidAt != null }, { it.dueDate })).forEach { loan ->
                LifeCard(tone = Copy.loanTone(advice[loan.id]?.tone ?: "neutral")) {
                    Text(loan.note.ifBlank { "Зээл" }, color = colors.text, fontWeight = FontWeight.SemiBold)
                    val current = pending[loan.id]
                    if (current != null) {
                        MoneyText(Money.format(current.amount, currency), size = 22.sp)
                        val days = advice[loan.id]?.daysUntil
                        val status = when {
                            days == null -> ""
                            days < 0 -> " · Хугацаа ${-days} хоног хэтэрсэн"
                            days == 0 -> " · Өнөөдөр төлөх"
                            loan.reminderDays != null && days <= loan.reminderDays -> " · Сануулах · ${days} хоног үлдсэн"
                            else -> " · ${days} хоног үлдсэн"
                        }
                        Muted("Төлөх хугацаа ${loan.dueDate}$status")
                    } else {
                        Muted("Төлж дууссан · ${Money.format(loan.amount, currency)}")
                    }
                    loan.payments.sortedByDescending { it.date }.forEach { payment ->
                        Muted("${payment.date} · ${Money.format(payment.amount, currency)}" +
                            if (payment.expenseId != null) " · Гүйлгээтэй холбосон" else " · Гараар бүртгэсэн")
                    }
                }
            }
        }
    }
}
