package life.android.ui.spend

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.progressSemantics
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.CardGiftcard
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Favorite
import androidx.compose.material.icons.outlined.HourglassEmpty
import androidx.compose.material.icons.outlined.PauseCircle
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material.icons.outlined.TrackChanges
import androidx.compose.material.icons.outlined.AccountBalance
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import life.android.data.BalanceComparisonCopy
import life.android.data.Copy
import life.android.data.ForeseeDay
import life.android.data.MobileSnapshot
import life.android.data.Money
import life.android.data.SpendSnapshot
import life.android.data.SteamWishlist
import life.android.data.steamPriceInMnt
import life.android.data.steamPriceMnt
import life.android.data.steamPriceUsd
import java.time.Instant
import life.android.data.Tone
import life.android.data.findCategory
import life.android.data.formatDay
import life.android.data.pluralDays
import life.android.data.todayLong
import life.android.ui.components.BudgetRow
import life.android.ui.components.CategoryBars
import life.android.ui.components.DailyBars
import life.android.ui.components.Eyebrow
import life.android.ui.components.IconBadge
import life.android.ui.components.LifeCard
import life.android.ui.components.MoneyText
import life.android.ui.components.Muted
import life.android.ui.components.ProgressTrack
import life.android.ui.components.SectionLabel
import life.android.ui.components.SegmentedTabs
import life.android.ui.components.StatTile
import life.android.ui.components.TwoCol
import life.android.ui.components.toneColor
import life.android.ui.theme.Wish
import life.android.ui.theme.lifeColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SpendScreen(
    snapshot: MobileSnapshot,
    refreshing: Boolean,
    onRefresh: () -> Unit,
    onOpenActivity: () -> Unit,
    emailPending: Boolean = false,
    emailMessage: String = "",
    emailHasRequest: Boolean = false,
    onEmailOverview: () -> Unit = {},
    baseUrl: String,
    openSteamWishlist: Boolean = false,
    onWishlistOpened: () -> Unit = {},
) {
    val spend = snapshot.spend
    val currency = snapshot.currency
    val colors = lifeColors
    var pane by rememberSaveable { mutableStateOf("overview") }
    LaunchedEffect(openSteamWishlist) {
        if (openSteamWishlist) {
            pane = "wishlist"
            onWishlistOpened()
        }
    }
    PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.Bottom) {
                Column {
                    Eyebrow(todayLong())
                    Text("Daily pace", color = colors.text, fontSize = 28.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp)
                }
                TextButton(onClick = onOpenActivity) { Text("Transactions", color = colors.accent) }
            }

            LifeCard {
                TextButton(onClick = onEmailOverview, enabled = !emailPending) {
                    Text(if (emailPending) "Preparing email…" else if (emailHasRequest) "Retry email request" else "Email overview now", color = colors.accent)
                }
                Muted(emailMessage.ifBlank { "Last week's same weekday through now, emailed to your configured inbox." })
            }

            SegmentedTabs(
                items = listOf("overview" to "Overview", "plan" to "Plan", "insights" to "Insights", "wishlist" to "Wishlist"),
                selected = pane,
                onSelect = { pane = it },
            )

            when (pane) {
                "overview" -> {
                    val comparison = spend.balanceComparison
                    if (comparison?.basis == "bank" && comparison.currentBalance != null && comparison.currentObservedOn != null) {
                        LifeCard {
                            Eyebrow("Last reported bank balance")
                            Spacer(Modifier.height(4.dp))
                            MoneyText(Money.format(comparison.currentBalance, currency, precise = true))
                            Muted("Bank SMS · ${BalanceComparisonCopy.date(comparison.currentObservedOn)}")
                        }
                    }
                    life.android.ui.components.BillsCard(spend.billAdvice, snapshot.bills?.fxStatus)
                    spend.betting?.takeIf { it.bets.isNotEmpty() }?.let { bets ->
                        LifeCard {
                            Eyebrow("BETTING · LIFETIME")
                            MoneyText("${if (bets.net > 0) "+" else ""}${Money.format(bets.net, currency)}", size = 24.sp)
                            Muted("${bets.wins} won · ${bets.lossesCount} lost · Win rate ${bets.winRate?.let { "${kotlin.math.round(it)}%" } ?: "—"}")
                            Muted("Profit on wins ${Money.format(bets.profit, currency)} · Lost stakes ${Money.format(bets.losses, currency)}")
                            Muted("Staked ${Money.format(bets.staked, currency)} · At risk ${Money.format(bets.atRisk, currency)}")
                            Muted("Expected returns ${Money.format(bets.expectedReturns, currency)} · includes stakes · not added to account")
                            if (bets.pending.isNotEmpty()) Muted("${bets.pending.size} flagged bets need an outcome. Open Spending on the web to mark lost or won.")
                        }
                    }
                    SurvivalBlock(spend, currency)
                    comparison?.let { BalanceComparisonCard(it, currency) }

                    StatTile(
                        label = "Missing amounts",
                        value = Money.format(spend.missingAmounts, currency),
                        hint = "Accumulated fees and unlogged deductions · SMS alerts start at ₮8,000",
                    )

                    TwoCol {
                        StatTile(
                            label = "Spent today",
                            value = Money.format(spend.todayTotal, currency),
                            hint = Copy.todayHint(spend),
                            tone = Copy.todayTone(spend),
                            modifier = Modifier.weight(1f),
                        )
                        StatTile(
                            label = Copy.surviveLabel(spend),
                            value = Copy.surviveValue(spend),
                            hint = Copy.surviveHint(spend),
                            tone = Copy.surviveTone(spend),
                            modifier = Modifier.weight(1f),
                        )
                    }
                    TwoCol {
                        StatTile(
                            label = "This week",
                            value = Money.format(spend.weekTotal, currency),
                            hint = "≈ ${Money.format(spend.weekTotal / 7.0, currency)}/day this week",
                            modifier = Modifier.weight(1f),
                        )
                    }
                    LifeCard(
                        glow = true,
                        tone = if (spend.canSpend != null && spend.canSpend > 0) Tone.Good else Tone.Default,
                    ) {
                        Eyebrow(
                            if ((spend.billAdvice?.markedCount ?: 0) > 0) {
                                "Leftover before bills"
                            } else {
                                "Leftover / can spend"
                            },
                        )
                        Spacer(Modifier.height(8.dp))
                        MoneyText(
                            Copy.leftoverValue(spend),
                            size = 30.sp,
                            color = if (spend.canSpend != null && spend.canSpend > 0) colors.good else colors.text,
                        )
                        Spacer(Modifier.height(4.dp))
                        Muted(Copy.leftoverHint(spend))
                        life.android.data.BillCopy.warning(spend.billAdvice)?.let { Muted(it) }
                    }

                    PaceBlock(spend)
                }

                "plan" -> {
                    ForeseeBlock(spend, currency)
                    LoanOrWishBlock(spend, currency)

                    LifeCard {
                        Eyebrow("Budget")
                        Spacer(Modifier.height(14.dp))
                        BudgetRow(
                            label = "Today vs survive on",
                            spent = spend.todayTotal,
                            limit = spend.dailyLimit,
                            currency = currency,
                            footerLeft = when {
                                spend.muteWarnings -> "Set a new current balance"
                                !spend.hasHardLimit -> "No hard limit"
                                spend.todayTotal > spend.dailyLimit && spend.todayCovered ->
                                    "Over today — leftover covers it"
                                spend.todayTotal > spend.dailyLimit -> "Over limit"
                                else -> null
                            },
                            footerRight = if (spend.hasHardLimit) {
                                "Cap ${Money.format(spend.dailyLimit, currency)}"
                            } else {
                                "No cap"
                            },
                            overCovered = spend.todayCovered,
                        )
                        Spacer(Modifier.height(16.dp))
                        if (spend.survival.status == "active") {
                            BudgetRow(
                                label = "Current balance window",
                                spent = spend.survival.spentThisCycle,
                                limit = spend.survival.spendable,
                                currency = currency,
                                footerLeft = "${Money.format(spend.survival.remaining, currency)} left",
                                footerRight = "Until ${formatDay(spend.survival.endDate)}",
                            )
                        } else {
                            BudgetRow(
                                label = "This month",
                                spent = spend.monthTotal,
                                limit = spend.monthlyCap,
                                currency = currency,
                                footerLeft = "${Money.format(spend.monthTotal, currency)} spent",
                                footerRight = "Cap ${Money.format(spend.monthlyCap, currency)}",
                            )
                        }
                        if (spend.pace.days > 0 && !spend.muteWarnings) {
                            Spacer(Modifier.height(10.dp))
                            Muted(
                                "${Money.format(spend.pace.total, currency)} over ${spend.pace.days} " +
                                    "day${if (spend.pace.days == 1) "" else "s"}" +
                                    (spend.pace.start?.let { " since ${formatDay(it)}" } ?: ""),
                            )
                        }
                    }
                }

                "wishlist" -> SteamWishlistPane(snapshot.steamWishlist, spend.billAdvice?.spendableAfterBills, baseUrl)

                else -> {
                    LifeCard {
                        SectionLabel("Trend", "Last 14 days")
                        Spacer(Modifier.height(8.dp))
                        DailyBars(spend.dailySeries, currency)
                    }

                    LifeCard {
                        SectionLabel("Categories", Money.format(spend.monthTotal, currency))
                        Spacer(Modifier.height(8.dp))
                        CategoryBars(spend.categoryBreakdown, currency)
                    }

                    val recent = spend.expenses.take(6)
                    LifeCard(onClick = onOpenActivity) {
                        SectionLabel("Recent")
                        Spacer(Modifier.height(8.dp))
                        if (recent.isEmpty()) {
                            Muted("No expenses yet")
                        } else {
                            recent.forEach { e ->
                                val cat = spend.categories.findCategory(e.category)
                                Row(
                                    Modifier.fillMaxWidth().padding(vertical = 8.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text(
                                            "${cat.emoji}  ${e.note.ifBlank { cat.label }}",
                                            color = colors.text,
                                            fontWeight = FontWeight.Medium,
                                        )
                                        Muted("${cat.label} · ${formatDay(e.date)}")
                                    }
                                    MoneyText(Money.format(e.amount, currency), size = 15.sp)
                                }
                            }
                        }
                    }

                    MoreStats(spend, currency)
                }
            }
            Spacer(Modifier.height(28.dp))
        }
    }
}

@Composable
private fun SteamWishlistPane(wishlist: SteamWishlist?, leftoverMnt: Double?, baseUrl: String) {
    val uri = LocalUriHandler.current
    val colors = lifeColors
    val now = Instant.now()
    LifeCard {
        SectionLabel("Steam")
        if (wishlist?.items.isNullOrEmpty()) Muted("Your Steam wishlist is empty.")
        TextButton(onClick = { uri.openUri(baseUrl.trimEnd('/') + "/spend/wishlist") }) {
            Text("Manage wishlist on web", color = colors.accent)
        }
    }
    val rows = wishlist?.items.orEmpty().map { item ->
        val sale = item.activeSale(now)
        Triple(item, sale, sale?.priceUsdCents ?: item.regularPriceUsdCents)
    }.sortedBy { (_, _, cents) -> cents ?: Long.MAX_VALUE }
    var remaining = leftoverMnt
    for ((item, sale, cents) in rows) {
        val amountMnt = cents?.let { steamPriceInMnt(it, wishlist?.usdToMntRate) }
        val cost = amountMnt?.toDouble()
        val budget = remaining
        val progress = if (cost != null && budget != null) {
            val covered = minOf(cost, budget.coerceAtLeast(0.0))
            remaining = budget - covered
            if (cost == 0.0) 1f else (covered / cost).toFloat()
        } else null
        LifeCard {
            SectionLabel(item.name)
            if (cents == null) {
                Muted("Price unavailable")
            } else {
                val price = listOfNotNull(steamPriceUsd(cents), amountMnt?.let(::steamPriceMnt)).joinToString(" ≈ ")
                Muted(if (sale == null) price else "${sale.percent}% off · $price")
                if (sale != null) Text(sale.countdown(now), color = colors.text, fontWeight = FontWeight.SemiBold)
            }
            item.appId?.let { appId ->
                TextButton(onClick = { uri.openUri("https://store.steampowered.com/app/$appId/") }) {
                    Text("Open Steam", color = colors.accent)
                }
            }
            if (progress != null) ProgressTrack(progress, modifier = Modifier.progressSemantics(progress), tone = Tone.Good)
        }
    }
}

@Composable
private fun SurvivalBlock(spend: SpendSnapshot, currency: String) {
    val s = spend.survival
    val colors = lifeColors
    val broke = s.status == "active" && s.remaining <= 0
    val tight = s.status == "active" && !broke && s.dailySurvival < s.baselineDaily * 0.75
    val tone = when (s.status) {
        "active" -> if (broke) Tone.Bad else if (tight) Tone.Warn else Tone.Good
        "awaiting_balance" -> Tone.Warn
        else -> Tone.Neutral
    }
    val icon = when (s.status) {
        "awaiting_balance" -> Icons.Outlined.HourglassEmpty
        "no_setup" -> Icons.Outlined.Savings
        "daily_only" -> Icons.Outlined.Bolt
        else -> Icons.Outlined.CalendarMonth
    }
    LifeCard(tone = tone) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            IconBadge(toneColor(tone)) { Icon(icon, null, tint = toneColor(tone)) }
            Column(Modifier.weight(1f)) {
                Eyebrow("Cycle budget")
                Spacer(Modifier.height(4.dp))
                Text(Copy.survivalTitle(s, currency), color = colors.text, fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
                Spacer(Modifier.height(4.dp))
                Muted(Copy.survivalSub(s, currency))
            }
        }
        if (s.status == "active") {
            Spacer(Modifier.height(16.dp))
            TwoCol {
                Mini("Budget remaining", Money.format(s.remaining, currency), Modifier.weight(1f), if (broke) Tone.Bad else Tone.Default)
                Mini("Spent", Money.format(s.spentThisCycle, currency), Modifier.weight(1f))
            }
            Spacer(Modifier.height(8.dp))
            TwoCol {
                Mini("Baseline", "${Money.format(s.baselineDaily, currency)}/day", Modifier.weight(1f))
                Mini("Days left", "${s.daysLeft}", Modifier.weight(1f))
            }
            Spacer(Modifier.height(12.dp))
            val pot = s.spendable
            val frac = if (pot > 0) (s.spentThisCycle / pot).toFloat() else 0f
            ProgressTrack(frac, tone = tone, height = 10.dp)
            Spacer(Modifier.height(6.dp))
            Muted(
                if (pot > 0) "${(frac * 100).toInt()}% of cycle budget used"
                else "—",
            )
            if (s.saveThisMonth) {
                Spacer(Modifier.height(6.dp))
                Muted(
                    "Saving ${Money.rate(s.savePercent, 0)}" +
                        if (s.savingsReserved > 0) " (${Money.format(s.savingsReserved, currency)}) this cycle" else " this cycle",
                )
            }
        }
    }
}

@Composable
private fun ForeseeBlock(spend: SpendSnapshot, currency: String) {
    val points = spend.foresee
    if (points.size < 2) return
    val colors = lifeColors
    var day by remember(points.size, spend.todayTotal, spend.survival.endDate) {
        mutableIntStateOf(minOf(2, points.size))
    }
    val point: ForeseeDay = points.getOrNull(day - 1) ?: points.first()
    val plan = spend.leftover?.dailyPlan ?: spend.dailyLimit
    val over = if (spend.hasHardLimit) point.averageDaily - plan else point.averageDaily
    LifeCard {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.Bottom) {
            Column {
                Eyebrow("Foresee days")
                Text(
                    "Day ${point.day}  ·  ${point.label}",
                    color = colors.text,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 18.sp,
                )
            }
            Muted("Today → ${points.last().label}")
        }
        Spacer(Modifier.height(12.dp))
        Slider(
            value = day.toFloat(),
            onValueChange = { day = it.toInt().coerceIn(1, points.size) },
            valueRange = 1f..points.size.toFloat(),
            steps = (points.size - 2).coerceAtLeast(0),
            colors = SliderDefaults.colors(
                thumbColor = colors.accent,
                activeTrackColor = colors.accent,
                inactiveTrackColor = colors.border,
            ),
        )
        Spacer(Modifier.height(4.dp))
        TwoCol {
            Mini(
                "Avg if idle",
                "${Money.format(point.averageDaily, currency)}/day",
                Modifier.weight(1f),
                if (point.underLimit) Tone.Good else Tone.Bad,
            )
            Mini(
                if (point.cashDeficit > 0) "Cash shortfall" else if (!spend.hasHardLimit) "Today spread" else if (point.underLimit) "Under plan" else "Over plan",
                if (point.cashDeficit > 0) {
                    Money.format(point.cashDeficit, currency)
                } else if (spend.hasHardLimit) {
                    val sign = if (over > 0) "+" else ""
                    "$sign${Money.format(over, currency)}"
                } else {
                    Money.format(point.averageDaily, currency)
                },
                Modifier.weight(1f),
            )
        }
        Spacer(Modifier.height(8.dp))
        TwoCol {
            Mini("Leftover by then", Money.format(point.leftover, currency), Modifier.weight(1f))
            Mini("Survive on from then", "${Money.format(point.dailySurvival, currency)}/day", Modifier.weight(1f))
        }
        Spacer(Modifier.height(8.dp))
        val averagedOver = if (point.averagedOver > 0) point.averagedOver else point.day
        Muted(
            "If you spend ₮0 after today, ${Money.format(points.first().averageDaily, currency)}/day averages down across $averagedOver day${if (averagedOver == 1) "" else "s"}${if (averagedOver > point.day) " (including days already spent)" else ""}. Remaining ${Money.format(point.remaining, currency)} · ${point.daysLeft} day${if (point.daysLeft == 1) "" else "s"} left from ${point.label}.",
            maxLines = 4,
        )
        Muted("Leftover keeps future planned days funded and cannot exceed your remaining cash.")
    }
}

@Composable
private fun Mini(label: String, value: String, modifier: Modifier = Modifier, tone: Tone = Tone.Default) {
    Column(modifier) {
        Muted(label)
        MoneyText(value, size = 16.sp, color = toneColor(tone))
    }
}

@Composable
private fun LoanOrWishBlock(spend: SpendSnapshot, currency: String) {
    val colors = lifeColors
    val advice = spend.loans.advice.firstOrNull()
    if (advice != null) {
        LifeCard(tone = Copy.loanTone(advice.tone)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                IconBadge(toneColor(Copy.loanTone(advice.tone))) {
                    Icon(Icons.Outlined.AccountBalance, null, tint = toneColor(Copy.loanTone(advice.tone)))
                }
                Column {
                    Eyebrow("Loan")
                    Text(Copy.loanTitle(advice), color = colors.text, fontWeight = FontWeight.SemiBold, fontSize = 18.sp)
                    Spacer(Modifier.height(4.dp))
                    Muted(Copy.loanTip(advice, currency))
                }
            }
            val extras = spend.loans.pending.drop(1)
            extras.forEach { loan ->
                Spacer(Modifier.height(8.dp))
                Muted("${loan.note.ifBlank { "Loan" }} · ${Money.format(loan.amount, currency)} · ${formatDay(loan.dueDate)}")
            }
        }
        return
    }
    if (spend.wishes.paused) return
    val next = spend.wishes.next
    val wishAdvice = spend.wishes.advice
    if (next == null) {
        LifeCard {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                IconBadge(Wish) { Icon(Icons.Outlined.CardGiftcard, null, tint = Wish) }
                Column {
                    Eyebrow("Saving for")
                    Text("Something you want?", color = colors.text, fontWeight = FontWeight.SemiBold, fontSize = 18.sp)
                    Spacer(Modifier.height(4.dp))
                    Muted("Add a wish on the web hub. Wishes hide while a loan is pending.")
                }
            }
        }
        return
    }
    val leftover = if ((spend.billAdvice?.markedCount ?: 0) > 0) spend.billAdvice?.spendableAfterBills ?: 0.0 else spend.canSpend ?: 0.0
    val progress = if (next.amount > 0) (kotlin.math.max(0.0, leftover) / next.amount).toFloat() else 0f
    LifeCard {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            IconBadge(Wish) { Icon(Icons.Outlined.CardGiftcard, null, tint = Wish) }
            Column {
                Eyebrow("Saving for")
                Text(next.name, color = colors.text, fontWeight = FontWeight.SemiBold, fontSize = 18.sp)
                Spacer(Modifier.height(4.dp))
                Muted(if ((spend.billAdvice?.markedCount ?: 0) > 0) "${Money.format(leftover, currency)} spendable after marked bills" else wishAdvice?.let { Copy.wishTip(it, currency) } ?: Money.format(next.amount, currency))
            }
        }
        Spacer(Modifier.height(12.dp))
        ProgressTrack(progress, tone = if (leftover >= next.amount) Tone.Good else Tone.Accent)
        Spacer(Modifier.height(6.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Muted("${Money.format(kotlin.math.max(0.0, leftover), currency)} leftover")
            Muted("${Money.format(next.amount, currency)} goal")
        }
    }
}

@Composable
private fun PaceBlock(spend: SpendSnapshot) {
    val copy = Copy.paceBanner(spend)
    val colors = lifeColors
    val icon = when (copy.tone) {
        Tone.Good -> Icons.Outlined.CheckCircle
        Tone.Bad -> Icons.Outlined.ErrorOutline
        Tone.Warn -> Icons.Outlined.Favorite
        Tone.Neutral -> if (spend.muteWarnings) Icons.Outlined.PauseCircle else Icons.Outlined.TrackChanges
        else -> Icons.Outlined.TrackChanges
    }
    LifeCard(tone = copy.tone) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            IconBadge(toneColor(copy.tone)) { Icon(icon, null, tint = toneColor(copy.tone)) }
            Column {
                Text(copy.title, color = colors.text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                if (copy.sub.isNotBlank()) {
                    Spacer(Modifier.height(4.dp))
                    Muted(copy.sub)
                }
            }
        }
    }
}

@Composable
private fun MoreStats(spend: SpendSnapshot, currency: String) {
    LifeCard {
        Eyebrow("This month")
        Spacer(Modifier.height(12.dp))
        TwoCol {
            Mini("Month total", Money.format(spend.monthTotal, currency), Modifier.weight(1f))
            Mini("Projected", Money.format(spend.projectedMonthSpend, currency), Modifier.weight(1f))
        }
        Spacer(Modifier.height(8.dp))
        TwoCol {
            Mini(
                "vs last month",
                spend.monthOverMonthChange?.let { Money.percent(it) } ?: "—",
                Modifier.weight(1f),
                if ((spend.monthOverMonthChange ?: 0.0) > 0) Tone.Warn else Tone.Good,
            )
            Mini("30-day avg", Money.format(spend.dailyAverage30, currency), Modifier.weight(1f))
        }
        Spacer(Modifier.height(8.dp))
        TwoCol {
            Mini("Streak", pluralDays(spend.streak), Modifier.weight(1f))
            Mini("Days tracked", "${spend.daysTracked}", Modifier.weight(1f))
        }
        spend.biggestExpenseThisMonth?.let { big ->
            Spacer(Modifier.height(10.dp))
            Muted("Biggest this month · ${Money.format(big.amount, currency)} ${big.note.ifBlank { big.category }}")
        }
    }
}
