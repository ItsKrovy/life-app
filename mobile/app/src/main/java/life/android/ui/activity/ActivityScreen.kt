package life.android.ui.activity

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import life.android.data.BankTransaction
import life.android.data.Expense
import life.android.data.MobileSnapshot
import life.android.data.Money
import life.android.data.SpendSnapshot
import life.android.data.findCategory
import life.android.data.formatDay
import life.android.ui.components.Chip
import life.android.ui.components.Eyebrow
import life.android.ui.components.MoneyText
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

internal fun SpendSnapshot.activityTransactions(receiptsOnly: Boolean): List<Expense> =
    if (receiptsOnly) transactions.filter { it.bank != null } else transactions.ifEmpty { expenses }

internal fun Expense.refundDescription(receipts: Map<String, BankTransaction>): String? {
    val receipt = bank ?: return null
    val partner = refundPartnerId?.let(receipts::get) ?: return null
    if (receipt.direction == partner.direction) return null
    val label = if (receipt.direction == "income") "Анхны төлбөр" else "Буцаалт"
    return listOf(label, partner.date.replace('-', '.'), partner.note.trim()).filter { it.isNotBlank() }.joinToString(" · ")
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ActivityScreen(
    snapshot: MobileSnapshot,
    highlightedIds: Set<String>,
    refreshing: Boolean,
    onRefresh: () -> Unit,
    onHighlightsSeen: () -> Unit,
    hubUrl: String,
) {
    val colors = lifeColors
    val uri = LocalUriHandler.current
    var query by rememberSaveable { mutableStateOf("") }
    var category by rememberSaveable { mutableStateOf("all") }
    val spend = snapshot.spend
    val catalog = spend.categories.ifEmpty { life.android.data.FALLBACK_CATEGORIES }

    LaunchedEffect(highlightedIds) {
        if (highlightedIds.isNotEmpty()) {
            delay(6_000)
            onHighlightsSeen()
        }
    }

    var pane by rememberSaveable { mutableStateOf("expenses") }
    val transactions = remember(spend.transactions, spend.expenses, pane) {
        if (pane == "logs" || pane == "salary") emptyList() else spend.activityTransactions(pane == "receipts")
    }
    // Look up the other receipt before filtering, even if the expense has a different id.
    val receipts = remember(transactions) {
        transactions.mapNotNull { it.bank }.associateBy { it.id }
    }
    val grouped = transactions
        .sortedWith(compareByDescending<Expense> { it.date }.thenByDescending { it.createdAt })
        .filter { e ->
            (category == "all" || if (category == "income") e.bank?.direction == "income"
                else e.bank?.direction != "income" && e.category == category) &&
                (query.isBlank() ||
                    e.note.contains(query, true) ||
                    e.refundDescription(receipts)?.contains(query, true) == true ||
                    (e.refundPartnerId != null && "Буцаалт".contains(query, true)) ||
                    (e.bank?.direction == "income" && "income".contains(query, true)) ||
                    catalog.findCategory(e.category).label.contains(query, true))
        }
        .groupBy { it.date }

    PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item {
                Text(
                    when (pane) {
                        "logs" -> "Бүртгэл"
                        "salary" -> "Цалингийн бүртгэл"
                        else -> "Үйл ажиллагаа"
                    },
                    color = colors.text,
                    fontSize = 28.sp,
                    fontWeight = FontWeight.Bold,
                )
                Spacer(Modifier.height(4.dp))
                if (pane != "salary") {
                    Muted(
                        if (pane == "logs") "Байнгын үйлдлийн түүх"
                        else "${transactions.size} гүйлгээ · хамгийн сүүлийн үеийн эхнийх",
                    )
                }
                Spacer(Modifier.height(12.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Chip("Гүйлгээ", pane == "expenses") { pane = "expenses" }
                    Chip("Банкны хүлээн", pane == "receipts") { pane = "receipts" }
                    Chip("Цалингийн бүртгэл", pane == "salary") { pane = "salary" }
                    Chip("Бүртгэл", pane == "logs") { pane = "logs" }
                }
                Spacer(Modifier.height(12.dp))
            }
            if (pane == "logs") {
                logsItems(snapshot)
                item { Spacer(Modifier.height(28.dp)) }
                return@LazyColumn
            }
            if (pane == "salary") {
                salaryLogItems(snapshot.salaryLogs) { uri.openUri(hubUrl.trimEnd('/') + "/spend/salary-logs") }
                item { Spacer(Modifier.height(28.dp)) }
                return@LazyColumn
            }
            item {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text("Хайлтын тэмдэглэл эсвэл ангилал") },
                    leadingIcon = { Icon(Icons.Outlined.Search, null, tint = colors.muted) },
                    singleLine = true,
                    shape = RoundedCornerShape(16.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = colors.accent,
                        unfocusedBorderColor = colors.border,
                        focusedTextColor = colors.text,
                        unfocusedTextColor = colors.text,
                    ),
                )
                Spacer(Modifier.height(10.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Chip("Бүгд", category == "all") { category = "all" }
                    Chip("↙ Income", category == "income") { category = "income" }
                    catalog.forEach { cat ->
                        Chip("${cat.emoji} ${cat.label}", category == cat.id) { category = cat.id }
                    }
                }
                Spacer(Modifier.height(8.dp))
            }
            if (grouped.isEmpty()) {
                item { Muted("Юу ч нийцэхгүй.") }
            }
            grouped.forEach { (date, rows) ->
                item {
                    Eyebrow(formatDay(date))
                    Spacer(Modifier.height(4.dp))
                }
                itemsIndexed(rows, key = { index, expense -> "${expense.id}#$index" }) { _, expense ->
                    ExpenseRow(
                        expense = expense,
                        refundDescription = expense.refundDescription(receipts),
                        currency = snapshot.currency,
                        catalog = catalog,
                        highlighted = expense.id in highlightedIds,
                    )
                    expense.bank?.missingAmount?.takeIf { it > 0 }?.let { difference ->
                        Text(
                            "Бүртгэлгүй дүн · ${Money.format(difference, snapshot.currency)}",
                            modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                            textAlign = TextAlign.Center,
                            color = colors.muted,
                            fontSize = 12.sp,
                        )
                    }
                }
            }
            item { Spacer(Modifier.height(28.dp)) }
        }
    }
}

@Composable
private fun ExpenseRow(
    expense: Expense,
    refundDescription: String?,
    currency: String,
    catalog: List<life.android.data.CategoryInfo>,
    highlighted: Boolean,
) {
    val colors = lifeColors
    val income = expense.bank?.direction == "income"
    val cat = catalog.findCategory(expense.category).let {
        when {
            income -> it.copy(label = if (expense.refundPartnerId != null) "Буцаалт" else "Орлого", emoji = "↙")
            expense.bankOnly && !expense.bankCategorized -> it.copy(label = "Банкны төлбөр")
            else -> it
        }
    }
    val bg by animateColorAsState(
        if (highlighted) colors.accent.copy(alpha = 0.16f) else colors.card,
        label = "hl",
    )
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(bg)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(
                "${cat.emoji}  ${expense.note.ifBlank { cat.label }}",
                color = colors.text,
                fontWeight = FontWeight.Medium,
            )
            val kind = when {
                !income && expense.refundPartnerId != null -> " · Буцаасан"
                expense.refundedAt != null -> " · буцаасан · зарцуулаагүй"
                expense.kind == "recovery" -> " · Заавал авах · зарцуулалтыг нөхөх"
                expense.kind == "savings" -> " · хадгаламжийн шилжүүлэлт · зарцуулахгүй"
                expense.kind == "self_tax" -> " · өөртөө татвар · зарцуулахгүй байх"
                expense.kind == "loan" -> " · зээлийн төлбөр · зарцуулахгүй"
                else -> ""
            }
            Muted("${cat.label}$kind")
            refundDescription?.let { Muted(it) }
            if (expense.differentSource) Muted("Өөр эх үүсвэрээс төлсөн")
            if (expense.betIncome) Muted("Тоглолтын орлого · зөвхөн тэмдэглэгээ")
            expense.bet?.let { bet ->
                Muted("Тоглоомын · ${bet.status} · магадлал ${bet.odds}")
                if (bet.status == "won") Muted("Бодлогын өгөөж: ${Money.format(expense.amount * bet.odds, currency)} · дансанд нэмэгдээгүй")
            }
            expense.bank?.let { Muted("Тухай үеийн үлдэгдэл: ${Money.format(it.balance, currency, true)}") }
            expense.refundAmount?.takeIf { expense.refundedAt != null }?.let { amount ->
                val effect = if (expense.differentSource) "дансны үлдэгдэл өөрчлөгдөөгүй" else "үлдэгдэлд нэмсэн"
                Muted("${Money.format(amount, currency)} хүлээн авсан · $effect")
            }
        }
        MoneyText("${if (income) "+" else "−"}${Money.format(expense.bank?.amount ?: expense.amount, currency, expense.bank != null)}", size = 16.sp)
    }
}
