package life.android.korean

import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.temporal.TemporalAdjusters

data class KoreanReminder(val section: String, val at: Instant, val periodKey: String) { val key: String get() = "$section:$periodKey" }
object KoreanReminderPlan {
    fun effective(s: KoreanSettings, now: Instant): KoreanSettings = s.copy(
        timezone = if (s.timezoneEffectiveAt != null && !now.isBefore(Instant.parse(s.timezoneEffectiveAt))) s.pendingTimezone ?: s.timezone else s.timezone,
        openingDay = if (s.openingEffectiveAt != null && !now.isBefore(Instant.parse(s.openingEffectiveAt))) s.pendingOpeningDay ?: s.openingDay else s.openingDay,
    )
    fun quiet(at: ZonedDateTime, s: KoreanSettings): ZonedDateTime {
        val start = LocalTime.parse(s.quietStart); val end = LocalTime.parse(s.quietEnd); val t = at.toLocalTime()
        if (start == end) return at
        val inQuiet = if (start < end) t >= start && t < end else t >= start || t < end
        if (!inQuiet) return at
        val date = if (start > end && t >= start) at.toLocalDate().plusDays(1) else at.toLocalDate()
        return date.atTime(end).atZone(at.zone)
    }
    fun candidates(d: KoreanDashboard, now: Instant): List<KoreanReminder> {
        val s = effective(d.settings, now); if (!s.reminders) return emptyList()
        val zone = ZoneId.of(s.timezone); val today = now.atZone(zone).toLocalDate()
        val monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        val result = mutableListOf<KoreanReminder>()
        for (offset in -1L..2L) {
            val date = today.plusDays(offset)
            val at = quiet(date.atTime(LocalTime.parse(s.dailyTime)).atZone(zone), s)
            val key = at.toLocalDate().toString()
            if (d.daily?.periodKey == key && d.daily.status in listOf("completed", "locked")) continue
            result.add(KoreanReminder("daily", at.toInstant(), key))
        }
        for (offset in listOf(0L, 1L)) {
            var week = monday.plusWeeks(offset)
            var at = quiet(week.plusDays(s.openingDay - 1L).atTime(LocalTime.parse(s.weeklyTime)).atZone(zone), s)
            if (!at.toLocalDate().isBefore(week.plusWeeks(1))) {
                week = week.plusWeeks(1)
                at = week.plusDays(s.openingDay - 1L).atTime(LocalTime.parse(s.quietEnd)).atZone(zone)
            }
            if (d.weekly?.periodKey == week.toString() && (d.weekly.sealedAt != null || d.weekly.status in listOf("completed", "locked"))) continue
            result.add(KoreanReminder("weekly", at.toInstant(), week.toString()))
        }
        return result.distinctBy { it.key }
    }
    fun expired(r: KoreanReminder, s: KoreanSettings, now: Instant): Boolean {
        val zone = ZoneId.of(effective(s, now).timezone)
        val deadline = LocalDate.parse(r.periodKey).plusDays(if (r.section == "weekly") 7 else 1).atStartOfDay(zone).toInstant()
        return !now.isBefore(deadline)
    }
}
