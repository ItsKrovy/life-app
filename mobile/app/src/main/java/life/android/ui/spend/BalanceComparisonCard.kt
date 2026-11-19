package life.android.ui.spend

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import life.android.data.BalanceComparison
import life.android.data.BalanceComparisonCopy
import life.android.data.Money
import life.android.ui.components.Eyebrow
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.components.SegmentedTabs
import life.android.ui.theme.lifeColors

@Composable
fun BalanceComparisonCard(comparison: BalanceComparison, currency: String) {
    var mode by rememberSaveable { mutableStateOf("month") }
    val point = if (mode == "month") comparison.sameDateLastMonth else comparison.previousCycleDay
    LifeCard {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
            Eyebrow("Balance lookback")
            if (comparison.basis == "bank" && comparison.currentBalance != null && comparison.currentObservedOn != null) {
                Text(
                    "Last reported bank balance ${Money.format(comparison.currentBalance, currency, precise = true)}" +
                        " · ${BalanceComparisonCopy.date(comparison.currentObservedOn)}",
                    color = lifeColors.text,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            SegmentedTabs(
                items = listOf("month" to "Last month", "cycle" to "Last cycle"),
                selected = mode,
                onSelect = { mode = it },
            )
            Muted(if (mode == "month") "Same date last month" else "Same elapsed day of the previous cycle")
            if (point.monthEndAdjusted) {
                Muted("Last month had no matching day; using its last day.")
            }
            if (mode == "cycle" && point.cycleStart != null && point.cycleEnd != null) {
                Muted("Cycle day ${point.cycleDay} · ${BalanceComparisonCopy.date(point.cycleStart)} – ${BalanceComparisonCopy.date(point.cycleEnd)}")
            }
            Text(BalanceComparisonCopy.fact(comparison, point, currency, mode == "cycle"), color = lifeColors.text)
            if (point.observedOn != null && point.observedOn != point.date) {
                Muted("Last bank SMS before that date: ${BalanceComparisonCopy.date(point.observedOn)}.")
            }
            point.gap?.takeIf { point.status == "available" && it != 0.0 }?.let { gap ->
                Text("${Money.format(kotlin.math.abs(gap), currency, point.source == "bank")} ${if (gap > 0) "less" else "more"} today.",
                    color = lifeColors.text, fontWeight = FontWeight.SemiBold)
            }
            BalanceComparisonCopy.potential(comparison, point, currency)?.let { Muted(it) }
            Muted(BalanceComparisonCopy.note(comparison))
        }
    }
}
