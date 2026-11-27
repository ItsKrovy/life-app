package life.android.data

import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

internal val MONGOLIAN_LOCALE: Locale = Locale.forLanguageTag("mn-MN")
private val DAY = DateTimeFormatter.ofPattern("M-р сарын d", MONGOLIAN_LOCALE)
private val DAY_LONG = DateTimeFormatter.ofPattern("M-р сарын d, EEEE гараг", MONGOLIAN_LOCALE)
private val STAMP = DateTimeFormatter.ofPattern("M-р сарын d · HH:mm", MONGOLIAN_LOCALE)

fun greeting(hour: Int = java.time.LocalTime.now().hour): String = when {
    hour < 12 -> "Өглөөний мэнд"
    hour < 18 -> "Өдрийн мэнд"
    else -> "Оройн мэнд"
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
    LocalDate.parse(isoDay.take(10)).dayOfWeek.getDisplayName(TextStyle.SHORT, MONGOLIAN_LOCALE)
}.getOrDefault(isoDay)
