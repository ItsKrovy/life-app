package life.android.data

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

object ElectricityReminderPlan {
    private val zone = ZoneId.of("Asia/Ulaanbaatar")

    fun nextAlarm(now: Instant): Instant {
        val scheduled = now.atZone(zone).withDayOfMonth(15).toLocalDate()
            .atTime(21, 0).atZone(zone)
        return (if (now < scheduled.toInstant()) scheduled else scheduled.plusMonths(1)).toInstant()
    }

    fun outstanding(meter: ElectricityMeter, now: Instant): LocalDate? {
        val due = nextAlarm(now).atZone(zone).minusMonths(1).toLocalDate()
        val started = meter.startedOn ?: return null
        val latest = meter.latestReading ?: return null
        return due.takeIf { started <= due.toString() && latest < due.toString() }
    }
}
