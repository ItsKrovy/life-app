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
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import life.android.data.GoalSavingsAccount
import life.android.data.GoalSavingsRetirementDeadline
import life.android.data.GoalSavingsSnapshot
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
    hubUrl: String,
) {
    val colors = lifeColors
    val savings = snapshot.savings
    val currency = "MNT"
    val uriHandler = LocalUriHandler.current
    var pane by rememberSaveable { mutableStateOf("accounts") }
    PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text("Хадгаламж", color = colors.text, fontSize = 28.sp, fontWeight = FontWeight.Bold)
            if (savings == null) {
                LifeCard {
                    Muted("Сэтгэлтийн дүрс хараахан байхгүй. Вэб төв дээр сэтгэлтийн модулийг нээ.")
                }
                return@Column
            }
            SegmentedTabs(
                items = listOf("accounts" to "Данс", "plan" to "Төлөвлөгөө", "overview" to "Тэтгэвэр", "history" to "Түүх"),
                selected = pane,
                onSelect = { pane = it },
            )
            if (pane == "accounts" || pane == "plan") {
                if (pane == "accounts") {
                    LifeCard {
                        Eyebrow(savings.goals?.retirementName ?: "Тэтгэвэр")
                        MoneyText(Money.format(savings.balance, currency, precise = true), size = 28.sp)
                        Muted(savings.productName.ifBlank { "Нийлмэл хүүтэй данс" })
                        RetirementDeadline(savings.goals?.retirementDeadline)
                    }
                    savings.goals?.accounts?.firstOrNull { it.id == GoalSavingsAccount.EMERGENCY_FUND_ID }?.let { fund ->
                        LifeCard(glow = true, tone = Tone.Good) {
                            Eyebrow(fund.name)
                            MoneyText(Money.format(fund.balance, currency, precise = true), size = 28.sp)
                            Muted(fund.targetAmount?.let { "Нөөцийн зорилго ${Money.format(it, currency, precise = true)}" }
                                ?: "Гэнэтийн хэрэгцээнд зориулсан нөөц")
                            TextButton(onClick = { uriHandler.openUri(hubUrl.trimEnd('/') + "/savings/emergency-fund") }) {
                                Text("Сангаа нээх")
                            }
                        }
                    }
                }
                GoalSavingsDetails(savings.goals, pane == "plan") {
                    val path = if (pane == "plan") "/savings/plan" else "/savings"
                    uriHandler.openUri(hubUrl.trimEnd('/') + path)
                }
                return@Column
            }
            LifeCard(glow = true, tone = Tone.Good) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    IconBadge(colors.accent) { Icon(Icons.Outlined.Savings, null, tint = colors.accent) }
                    Column {
                        Eyebrow("Одоогийн үлдэгдэл")
                        Text(
                            savings.productName.ifBlank { "Нийлмэл хүүтэй данс" },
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
                        if (savings.termMonths > 0) "хэрэв бонус олсон бол · ${Money.rate(savings.taxRate, 0)} хүүгийн татвараас хойш"
                        else "APR · ${Money.rate(savings.taxRate, 0)} хүүгийн татварын дараа",
                )
            }
            if (pane == "overview") {
                savings.goals?.retirementDeadline?.let { deadline ->
                    LifeCard { RetirementDeadline(deadline) }
                }
                TwoCol {
                    StatTile(
                        "Өдрийн хүү",
                        Money.format(savings.dailyInterest, currency),
                        modifier = Modifier.weight(1f),
                        tone = Tone.Good,
                    )
                    StatTile(
                        "Энэ сарын цэвэр дүн",
                        Money.format(savings.monthlyNetInterest, currency),
                        modifier = Modifier.weight(1f),
                        tone = Tone.Good,
                    )
                }
                TwoCol {
                    StatTile(
                        "Сар бүр нэмэх дүн",
                        Money.format(savings.monthlyContribution, currency),
                        modifier = Modifier.weight(1f),
                    )
                    StatTile(
                        "Хугацаа",
                        if (savings.termMonths > 0) "${savings.termMonths} сар" else "—",
                        modifier = Modifier.weight(1f),
                        hint = savings.termStartDate?.let { "${formatDay(it)} эхлэв" },
                    )
                }
                TwoCol {
                    StatTile("Бодит хүүгийн хувь", Money.rate(savings.effectiveRate), modifier = Modifier.weight(1f))
                    StatTile("Суурь хүүгийн хувь", Money.rate(savings.baseRate), modifier = Modifier.weight(1f))
                }
            } else {
                LifeCard {
                    Eyebrow("Орлого")
                    Spacer(Modifier.height(10.dp))
                    val history = savings.depositHistory.sortedByDescending { it.date }
                    if (history.isEmpty()) {
                        Muted("Энэ зураг дээр хадгаламжийн түүх байхгүй.")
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

@Composable
private fun GoalSavingsDetails(goals: GoalSavingsSnapshot?, showPlan: Boolean, onOpenWeb: () -> Unit) {
    val colors = lifeColors
    if (showPlan) {
        LifeCard {
            Eyebrow("Сарын хадгаламжийн төлөвлөгөө")
            val plan = goals?.currentPlan
            if (plan == null) {
                Muted("Энэ тойрогт хадгалагдсан төлөвлөгөө байхгүй.")
            } else {
                Muted("${formatDay(plan.startDate)}-аас ${formatDay(plan.endDate)} хүртэл")
                Spacer(Modifier.height(8.dp))
                Muted(plan.summary)
                MoneyText(Money.format(plan.allocations.sumOf { it.amount }, precise = true), size = 28.sp)
                RetirementDeadline(plan.retirementDeadline)
                val retirementImpact = plan.retirementImpact
                val retirementDeadline = plan.retirementDeadline
                plan.allocations.forEach { allocation ->
                    Row(
                        Modifier.fillMaxWidth().padding(top = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(allocation.name, color = colors.text, fontWeight = FontWeight.Medium)
                            if (allocation.reason.isNotBlank()) Muted(allocation.reason)
                            if (allocation.accountId == "retirement" && retirementImpact != null && retirementDeadline != null) {
                                val projected = Money.format(retirementImpact.balanceWithTransfer, precise = true)
                                val increase = Money.format(
                                    retirementImpact.balanceWithTransfer - retirementImpact.balanceWithoutTransfer,
                                    precise = true,
                                )
                                Muted("${retirementDeadline.age} насны үед ${projected} (${increase} илүү) шилжүүлснээр төлөвлөсөн.")
                            }
                        }
                        MoneyText(Money.format(allocation.amount, precise = true), size = 15.sp)
                    }
                }
            }
            TextButton(onClick = onOpenWeb) { Text("Вэб дээрх нээлттэй төлөвлөгөө") }
        }
    } else {
        goals?.accounts.orEmpty().filter { it.id != GoalSavingsAccount.EMERGENCY_FUND_ID }.forEach { account ->
            LifeCard {
                Eyebrow(account.name)
                MoneyText(Money.format(account.balance, precise = true), size = 24.sp)
                account.targetAmount?.let { Muted("Зорилго ${Money.format(it, precise = true)}") }
                account.targetDate?.let { Muted("${formatDay(it)}-ийн захиалгаар") }
            }
        }
        TextButton(onClick = onOpenWeb) { Text("Вэб дээр дансыг удирдах") }
    }
}

@Composable
private fun RetirementDeadline(deadline: GoalSavingsRetirementDeadline?) {
    if (deadline == null) return
    Muted(
        listOfNotNull("${deadline.age} насны эцсийн хугацаа", deadline.targetDate, deadline.timeRemaining)
            .joinToString(" · "),
    )
}

private fun sourceLabel(source: String?): String = when (source) {
    "spend" -> "Зарлагын бүртгэлээс"
    "foresee" -> "Ирээдүйн тооцоо"
    "manual" -> "Гараар"
    else -> "Орлого"
}
