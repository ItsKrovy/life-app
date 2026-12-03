package life.android.data

import java.time.Instant
import life.android.fasting.fastingCountdown

enum class NotifyTone { Good, Bad, Warn, Neutral }

data class NotifyBoard(
    /** Status-bar / collapsed title: today spent only. */
    val spent: String,
    val todayTotal: Double = 0.0,
    val currency: String = "MNT",
    val limit: String?,
    val delta: String?,
    val deltaTone: NotifyTone,
    val canSpend: String?,
    val canSpendTone: NotifyTone,
    val remaining: String?,
    val daysLeft: String?,
    val latestLabel: String?,
    val latestAmount: String?,
    val headline: String? = null,
    val overspend: Boolean = false,
    val progress: Int = 0,
    val nextBill: String? = null,
    val billWarning: String? = null,
    val billsReserved: Boolean = false,
    val heater: String? = null,
    val trackingDisabled: Boolean = false,
) {
    val hasLimit: Boolean get() = limit != null
}

object NotifyCopy {
    fun dashboard(snapshot: MobileSnapshot, headline: String? = null, now: Instant = Instant.now()): NotifyBoard {
        val spend = snapshot.spend
        val currency = snapshot.currency
        val over = isOverToday(spend)
        val covered = over && spend.todayCovered
        val reservesBills = (spend.billAdvice?.markedCount ?: 0) > 0
        val can = if (reservesBills) spend.billAdvice?.spendableAfterBills else spend.canSpend?.takeIf { spend.leftover != null }
        val latest = spend.latestExpense
        val cat = latest?.let { spend.categories.findCategory(it.category) }
        val progress = if (spend.hasHardLimit && spend.dailyLimit > 0) {
            ((spend.todayTotal / spend.dailyLimit) * 100.0).toInt().coerceIn(0, 100)
        } else {
            0
        }
        val remaining = spend.survival.takeIf { it.status == "active" }
        return NotifyBoard(
            spent = Money.format(spend.todayTotal, currency),
            todayTotal = spend.todayTotal,
            currency = currency,
            limit = if (spend.hasHardLimit) Money.format(spend.dailyLimit, currency) else null,
            delta = deltaText(spend, currency, over, covered),
            deltaTone = when {
                over && covered -> NotifyTone.Warn
                over -> NotifyTone.Bad
                spend.hasHardLimit && !spend.muteWarnings -> NotifyTone.Good
                else -> NotifyTone.Neutral
            },
            canSpend = can?.let { Money.format(it, currency) },
            canSpendTone = when {
                can == null -> NotifyTone.Neutral
                can > 0 -> NotifyTone.Good
                else -> NotifyTone.Bad
            },
            remaining = remaining?.let { Money.format(kotlin.math.max(0.0, it.remaining), currency) },
            daysLeft = remaining?.let { pluralDays(it.daysLeft) },
            latestLabel = latest?.let { "${cat?.emoji.orEmpty()}  ${it.note.ifBlank { cat?.label ?: it.category }}" },
            latestAmount = latest?.let { Money.format(it.amount, currency) },
            headline = headline,
            overspend = over && !covered,
            progress = progress,
            nextBill = BillCopy.nextLine(spend.billAdvice),
            billWarning = BillCopy.warning(spend.billAdvice),
            billsReserved = reservesBills,
            heater = listOfNotNull(
                snapshot.heater?.status(now),
                fastingCountdown(snapshot.fasting?.active, now.toEpochMilli()),
            ).joinToString(" · ").takeIf { it.isNotEmpty() },
            trackingDisabled = !spend.trackingEnabled,
        )
    }

    fun expense(expense: Expense, snapshot: MobileSnapshot): NotifyBoard {
        val cat = snapshot.spend.categories.findCategory(expense.category)
        val note = expense.note.ifBlank { cat.label }
        return dashboard(
            snapshot,
            headline = "${Money.format(expense.amount, snapshot.currency)}  ${cat.emoji}  $note",
        )
    }

    private fun isOverToday(spend: SpendSnapshot): Boolean =
        spend.hasHardLimit && !spend.muteWarnings && spend.todayTotal > spend.dailyLimit

    private fun deltaText(
        spend: SpendSnapshot,
        currency: String,
        over: Boolean,
        covered: Boolean,
    ): String? = when {
        spend.muteWarnings -> "Одоогийн үлдэгдлээ шинэчилнэ үү"
        !spend.hasHardLimit -> null
        over && covered -> "-${Money.format(spend.todayTotal - spend.dailyLimit, currency)} хэтэрсэн · илүүдэл нөхнө"
        over -> "-${Money.format(spend.todayTotal - spend.dailyLimit, currency)} хэтэрсэн"
        else -> "${Money.format(spend.dailyLimit - spend.todayTotal, currency)} зүүн"
    }
}
