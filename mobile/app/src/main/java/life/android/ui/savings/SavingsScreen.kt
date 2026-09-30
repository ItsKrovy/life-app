package life.android.ui.savings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import life.android.data.MobileSnapshot
import life.android.data.Money
import life.android.data.Tone
import life.android.data.formatDay
import life.android.ui.components.Eyebrow
import life.android.ui.components.IconBadge
import life.android.ui.components.LifeCard
import life.android.ui.components.MoneyText
import life.android.ui.components.Muted
import life.android.ui.components.SegmentedTabs
import life.android.ui.components.StatTile
import life.android.ui.components.TwoCol
import life.android.ui.theme.lifeColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SavingsScreen(
    snapshot: MobileSnapshot,
    refreshing: Boolean,
    onRefresh: () -> Unit,
) {
    val colors = lifeColors
    val savings = snapshot.savings
    val currency = snapshot.currency
    var pane by rememberSaveable { mutableStateOf("overview") }
    PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text("Savings", color = colors.text, fontSize = 28.sp, fontWeight = FontWeight.Bold)
            if (savings == null) {
                LifeCard {
                    Muted("No savings snapshot yet. Open the savings module on the web hub.")
                }
                return@Column
            }
            LifeCard(glow = true, tone = Tone.Good) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    IconBadge(colors.accent) { Icon(Icons.Outlined.Savings, null, tint = colors.accent) }
                    Column {
                        Eyebrow("Current balance")
                        Text(
                            savings.productName.ifBlank { "Compound account" },
                            color = colors.muted,
                            fontSize = 13.sp,
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))
                MoneyText(Money.format(savings.balance, currency), size = 36.sp, color = colors.text)
                Spacer(Modifier.height(6.dp))
                Muted(
                    "${Money.rate(savings.effectiveRate)} " +
                        if (savings.termMonths > 0) "if bonus earned · after ${Money.rate(savings.taxRate, 0)} interest tax"
                        else "APR · after ${Money.rate(savings.taxRate, 0)} interest tax",
                )
            }
            SegmentedTabs(
                items = listOf("overview" to "Overview", "history" to "Deposit history"),
                selected = pane,
                onSelect = { pane = it },
            )
            if (pane == "overview") {
                TwoCol {
                    StatTile(
                        "Daily interest",
                        Money.format(savings.dailyInterest, currency),
                        modifier = Modifier.weight(1f),
                        tone = Tone.Good,
                    )
                    StatTile(
                        "This month (net)",
                        Money.format(savings.monthlyNetInterest, currency),
                        modifier = Modifier.weight(1f),
                        tone = Tone.Good,
                    )
                }
                TwoCol {
                    StatTile(
                        "Monthly term",
                        Money.format(savings.monthlyContribution, currency),
                        modifier = Modifier.weight(1f),
                    )
                    StatTile(
                        "Term",
                        if (savings.termMonths > 0) "${savings.termMonths} mo" else "—",
                        modifier = Modifier.weight(1f),
                        hint = savings.termStartDate?.let { "Started ${formatDay(it)}" },
                    )
                }
                TwoCol {
                    StatTile("Effective rate", Money.rate(savings.effectiveRate), modifier = Modifier.weight(1f))
                    StatTile("Base rate", Money.rate(savings.baseRate), modifier = Modifier.weight(1f))
                }
            } else {
                LifeCard {
                    Eyebrow("Deposits")
                    Spacer(Modifier.height(10.dp))
                    val history = savings.depositHistory.sortedByDescending { it.date }
                    if (history.isEmpty()) {
                        Muted("No deposit history in this snapshot.")
                    } else {
                        history.take(30).forEach { row ->
                            Row(
                                Modifier.fillMaxWidth().padding(vertical = 8.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text(
                                        row.note?.takeIf { it.isNotBlank() } ?: sourceLabel(row.source),
                                        color = colors.text,
                                        fontWeight = FontWeight.Medium,
                                    )
                                    Muted("${formatDay(row.date)} · ${sourceLabel(row.source)}")
                                }
                                MoneyText(Money.format(row.amount, currency), size = 15.sp, color = colors.good)
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(28.dp))
        }
    }
}

private fun sourceLabel(source: String?): String = when (source) {
    "spend" -> "From spend"
    "foresee" -> "Foresee"
    "manual" -> "Manual"
    else -> "Deposit"
}
