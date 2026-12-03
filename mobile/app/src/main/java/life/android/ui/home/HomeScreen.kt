package life.android.ui.home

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
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.ArrowOutward
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import life.android.data.Copy
import life.android.data.LiveStatus
import life.android.data.MobileSnapshot
import life.android.data.Money
import life.android.data.Tone
import life.android.data.findCategory
import life.android.data.formatDay
import life.android.data.greeting
import life.android.data.pluralDays
import life.android.data.todayLong
import life.android.ui.components.Eyebrow
import life.android.ui.components.IconBadge
import life.android.ui.components.LifeCard
import life.android.ui.components.LivePill
import life.android.ui.components.MoneyText
import life.android.ui.components.Muted
import life.android.ui.theme.Wish
import life.android.ui.theme.lifeColors

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    snapshot: MobileSnapshot,
    live: LiveStatus?,
    lastError: String?,
    refreshing: Boolean,
    fromCache: Boolean,
    onRefresh: () -> Unit,
    hubUrl: String,
    onOpenSpend: () -> Unit,
    onOpenSavings: () -> Unit,
    onOpenActivity: () -> Unit,
) {
    val colors = lifeColors
    val spend = snapshot.spend
    val currency = snapshot.currency
    val uriHandler = LocalUriHandler.current
    PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Column {
                    Eyebrow(todayLong())
                    Spacer(Modifier.height(4.dp))
                    Text(greeting(), color = colors.text, fontSize = 28.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.6).sp)
                }
                LivePill(live)
            }
            if (lastError != null) {
                LifeCard(tone = Tone.Warn) {
                    Eyebrow("Сэргээж чадаагүй")
                    Spacer(Modifier.height(4.dp))
                    Muted(lastError)
                }
            } else if (fromCache) {
                Muted("Сүүлийн зургийг харуулж байна · шинэчлэхийн тулд татаарай")
            }

            LifeCard(glow = true, onClick = onOpenSpend) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        IconBadge(colors.accent) {
                            Icon(Icons.Outlined.AccountBalanceWallet, null, tint = colors.accent)
                        }
                        Column {
                            Text("Зарлага", color = colors.text, fontWeight = FontWeight.SemiBold)
                            Muted("Өнөөдөр болон сав")
                        }
                    }
                    Icon(Icons.Outlined.ArrowOutward, null, tint = colors.soft)
                }
                Spacer(Modifier.height(16.dp))
                MoneyText(Money.format(spend.todayTotal, currency), size = 32.sp)
                Spacer(Modifier.height(4.dp))
                Muted("өнөөдөр зарцуулсан")
                if (spend.survival.status == "active") {
                    Spacer(Modifier.height(8.dp))
                    Muted("${pluralDays(spend.survival.daysLeft)} зүүн · ${Money.format(kotlin.math.max(0.0, spend.survival.dailySurvival), currency)}/ өдөр")
                }
            }

            life.android.ui.components.BillsCard(spend.billAdvice, snapshot.bills?.fxStatus)

            val savings = snapshot.savings
            if (savings != null) {
                LifeCard(onClick = onOpenSavings) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            IconBadge(colors.good) {
                                Icon(Icons.Outlined.Savings, null, tint = colors.good)
                            }
                            Column {
                                Text("Хадгаламж", color = colors.text, fontWeight = FontWeight.SemiBold)
                                Muted(savings.productName.ifBlank { "Нийлмэл хүүтэй данс" })
                            }
                        }
                        Icon(Icons.Outlined.ArrowOutward, null, tint = colors.soft)
                    }
                    Spacer(Modifier.height(16.dp))
                    MoneyText(Money.format(savings.balance, currency), size = 32.sp)
                    Spacer(Modifier.height(4.dp))
                    val term = savings.termMonths > 0
                    Muted(
                        if (term) {
                            "${Money.format(savings.monthlyContribution, currency)} / сар · ${life.android.data.Money.rate(savings.effectiveRate)} · ${savings.termMonths}-сарын хадгаламж"
                        } else {
                            "+${Money.format(savings.dailyInterest, currency)} өнөөдөр · ${Money.rate(savings.effectiveRate)}"
                        },
                    )
                }
            }

            val loanAdvice = spend.loans.advice.firstOrNull()
            if (loanAdvice != null) {
                LifeCard(tone = Copy.loanTone(loanAdvice.tone)) {
                    Eyebrow("Зээл")
                    Spacer(Modifier.height(6.dp))
                    Text(Copy.loanTitle(loanAdvice), color = colors.text, fontWeight = FontWeight.SemiBold, fontSize = 18.sp)
                    Spacer(Modifier.height(4.dp))
                    Muted(Copy.loanTip(loanAdvice, currency))
                }
            } else if (!spend.wishes.paused) {
                val wish = spend.wishes.next
                if (wish != null) {
                    val advice = spend.wishes.advice
                    LifeCard {
                        Eyebrow("Хуримтлуулж байгаа зүйл", color = Wish)
                        Spacer(Modifier.height(6.dp))
                        Text(wish.name, color = colors.text, fontWeight = FontWeight.SemiBold, fontSize = 18.sp)
                        Spacer(Modifier.height(4.dp))
                        Muted(advice?.let { Copy.wishTip(it, currency) } ?: Money.format(wish.amount, currency))
                    }
                }
            }

            val latest = spend.latestExpense
            if (latest != null) {
                val cat = spend.categories.findCategory(latest.category)
                LifeCard(onClick = onOpenActivity) {
                    Eyebrow("Сүүлийн зардал")
                    Spacer(Modifier.height(10.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column(Modifier.weight(1f)) {
                            Text("${cat.emoji}  ${cat.label}", color = colors.text, fontWeight = FontWeight.Medium)
                            Muted(latest.note.ifBlank { formatDay(latest.date) })
                        }
                        MoneyText(Money.format(latest.amount, currency), size = 18.sp)
                    }
                }
            }
            LifeCard(onClick = { uriHandler.openUri("${hubUrl.trimEnd('/')}/korean") }) {
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Солонгос хэлний дасгалын хуудас", Modifier.weight(1f), color = colors.text, fontWeight = FontWeight.SemiBold)
                    Icon(Icons.Outlined.ArrowOutward, contentDescription = null, tint = colors.soft)
                }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}
