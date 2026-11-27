package life.android.data

import kotlinx.serialization.Serializable
import java.time.Instant
import kotlin.math.ceil

@Serializable
data class HeaterSchedule(
    val mode: String = "daily",
    val periods: List<HeaterPeriod> = emptyList(),
    val updatedAt: String = "",
    val enabled: Boolean = true,
    val startsAt: String? = null,
    val intervalMinutes: Int = 180,
    val onMinutes: Int = 30,
) {
    fun status(now: Instant = Instant.now()): String {
        if (!enabled) return "Халаагуурын хуваарь түр зогссон"
        if (mode == "daily") return dailyStatus(now)
        val start = runCatching { Instant.parse(startsAt).toEpochMilli() }.getOrNull()
            ?: return "Халаагуурын эхлэх цагийг тохируулна уу"
        if (intervalMinutes !in 2..10080 || onMinutes !in 1 until intervalMinutes) return "Халаагуурын хуваарь тодорхойгүй"
        val elapsed = now.toEpochMilli() - start
        val interval = intervalMinutes * 60_000L
        val phase = if (elapsed < 0) -1 else elapsed % interval
        if (phase >= 0 && phase < onMinutes * 60_000L) return "Халаагуур асаалттай"
        val remaining = if (elapsed < 0) -elapsed else interval - phase
        return "${ceil(remaining / 60_000.0).toLong()} минутын дараа халаагуур асна"
    }
    private fun dailyStatus(now: Instant): String {
        val ranges = periods.mapNotNull { p ->
            runCatching { java.time.LocalTime.parse(p.start).toSecondOfDay() / 60 to java.time.LocalTime.parse(p.end).toSecondOfDay() / 60 }.getOrNull()
        }.filter { it.first != it.second }
        if (ranges.isEmpty()) return "Халаагуур асах цагийн мужийг тохируулна уу"
        val time = now.atZone(java.time.ZoneId.of("Asia/Ulaanbaatar"))
        val minute = time.hour * 60 + time.minute
        fun on(at: Int) = ranges.any { (start, end) -> if (start < end) at >= start && at < end else at >= start || at < end }
        if (on(minute)) return "Халаагуур асаалттай"
        val remaining = (1..1440).firstOrNull { on((minute + it) % 1440) } ?: return "Халаагуур унтарсан"
        return "${remaining} минутын дараа халаагуур асна"
    }
}

@Serializable
data class HeaterPeriod(val start: String, val end: String)
