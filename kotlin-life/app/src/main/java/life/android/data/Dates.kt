package life.android.data

import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

private val DAY = DateTimeFormatter.ofPattern("MMM d", Locale.US)
private val DAY_LONG = DateTimeFormatter.ofPattern("EEEE, MMMM d", Locale.US)
private val STAMP = DateTimeFormatter.ofPattern("MMM d, HH:mm", Locale.US)

fun greeting(hour: Int = java.time.LocalTime.now().hour): String = when {
    hour < 12 -> "Good morning"
    hour < 18 -> "Good afternoon"
    else -> "Good evening"
}

fun todayLong(now: LocalDate = LocalDate.now()): String = now.format(DAY_LONG)

fun formatDay(isoDay: String?): String {
    if (isoDay.isNullOrBlank()) return "—"
    return runCatching { LocalDate.parse(isoDay.take(10)).format(DAY) }.getOrDefault(isoDay)
}

fun formatStamp(iso: String?): String {
    if (iso.isNullOrBlank()) return "—"
    return runCatching {
        OffsetDateTime.parse(iso).atZoneSameInstant(ZoneId.systemDefault()).format(STAMP)
    }.getOrElse {
        runCatching { LocalDate.parse(iso.take(10)).format(DAY) }.getOrDefault(iso)
    }
}

fun weekdayShort(isoDay: String): String = runCatching {
    LocalDate.parse(isoDay.take(10)).dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.US)
}.getOrDefault(isoDay)
