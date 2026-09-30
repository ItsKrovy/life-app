package life.android.data

import java.time.LocalDate
import java.time.LocalTime
import java.time.ZonedDateTime

/** Calendar dates follow the device timezone, including DST and travel. */
object BillReminderPlan {
    fun nextAlarm(now: ZonedDateTime): ZonedDateTime {
        val morning = now.toLocalDate().atTime(8, 0).atZone(now.zone)
        return if (morning.isAfter(now)) morning else now.toLocalDate().plusDays(1).atTime(8, 0).atZone(now.zone)
    }

    fun dueTomorrow(bills: List<ScheduledBill>, now: ZonedDateTime): List<ScheduledBill> {
        if (now.toLocalTime().isBefore(LocalTime.of(8, 0))) return emptyList()
        val tomorrow = now.toLocalDate().plusDays(1)
        return bills.filter { bill ->
            runCatching {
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
