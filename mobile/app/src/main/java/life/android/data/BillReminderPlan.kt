package life.android.data

import java.time.LocalDate
import java.time.LocalTime
import java.time.ZonedDateTime
import java.time.Instant
import java.math.BigDecimal
import java.math.RoundingMode

/** Calendar dates follow the device timezone, including DST and travel. */
object BillReminderPlan {
    /** Reprice future recurrences from cached schedules without a network request. */
    fun amountDue(bill: ScheduledBill, dueDate: LocalDate): Double {
        val base = bill.baseAmount ?: return bill.amount
        val discount = bill.discount ?: return base
        val date = dueDate.toString()
        if (date < discount.startsOn || date >= discount.endsOn) return base
        bill.discountedAmount?.let { return it }
        return BigDecimal.valueOf(base).multiply(BigDecimal.valueOf(100.0 - discount.percent))
            .divide(BigDecimal.valueOf(100)).setScale(2, RoundingMode.HALF_UP).toDouble()
    }

    fun nextAlarm(now: ZonedDateTime): ZonedDateTime {
        val morning = now.toLocalDate().atTime(8, 0).atZone(now.zone)
        return if (morning.isAfter(now)) morning else now.toLocalDate().plusDays(1).atTime(8, 0).atZone(now.zone)
    }

    fun dueTomorrow(bills: List<ScheduledBill>, now: ZonedDateTime): List<ScheduledBill> {
        if (now.toLocalTime().isBefore(LocalTime.of(8, 0))) return emptyList()
        val tomorrow = now.toLocalDate().plusDays(1)
        return bills.filter { bill ->
            runCatching {
                bill.estimatedAt?.let {
                    return@runCatching Instant.parse(it).atZone(now.zone).toLocalDate() == tomorrow
                }
                val first = LocalDate.parse(bill.nextDue)
                if (first > tomorrow) return@runCatching false
                val months = (tomorrow.year - first.year) * 12 + tomorrow.monthValue - first.monthValue
                val period = if (bill.frequency == "yearly") 12 else 1
                if (months % period != 0) return@runCatching false
                // Preserve the original billing day through February and short months.
                tomorrow.dayOfMonth == minOf(bill.anchorDay.coerceIn(1, 31), tomorrow.lengthOfMonth())
            }.getOrDefault(false)
        }
    }

    fun deliveryKey(bill: ScheduledBill, dueDate: LocalDate): String = "${bill.id}|$dueDate"
}
