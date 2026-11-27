package life.android.data

import kotlinx.serialization.Serializable
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.temporal.ChronoUnit
import java.util.Locale

@Serializable
data class SteamWishlist(
    val items: List<SteamWish> = emptyList(),
    val usdToMntRate: String? = null,
)

@Serializable
data class SteamWish(
    val id: String,
    val name: String,
    val appId: Long? = null,
    val manualSale: SteamSale? = null,
    val steamSale: SteamSale? = null,
    val regularPriceUsdCents: Long? = null,
) {
    fun activeSale(now: Instant): SteamSale? =
        listOfNotNull(manualSale, steamSale).firstOrNull { it.endsAt == null || it.deadline()?.isAfter(now) == true }
}

@Serializable
data class SteamSale(
    val percent: Int,
    val priceUsdCents: Long,
    val endsAt: String? = null,
) {
    fun deadline(): Instant? = endsAt?.let { runCatching { Instant.parse(it) }.getOrNull() }

    fun daysLeft(now: Instant): Long? = deadline()?.let { end ->
        val start = now.atZone(SteamReminderPlan.zone).toLocalDate()
        val last = end.minusMillis(1).atZone(SteamReminderPlan.zone).toLocalDate()
        ChronoUnit.DAYS.between(start, last)
    }

    fun countdown(now: Instant): String = when (val days = daysLeft(now)) {
        null -> "Steam эцсийн өдрийг өгөөгүй"
        0L -> "Өнөөдөр дуусах болно"
        1L -> "1 өдөр үлдлээ"
        else -> "${days} хоног үлдлээ"
    }

    fun usdPrice(): String = steamPriceUsd(priceUsdCents)

    fun mntPrice(rate: String?): String? = steamPriceInMnt(priceUsdCents, rate)?.let(::steamPriceMnt)
}

fun steamPriceUsd(usdCents: Long): String =
    String.format(Locale.US, "$%.2f USD", usdCents.toBigDecimal().movePointLeft(2))

fun steamPriceInMnt(usdCents: Long, rate: String?): BigDecimal? {
    if (usdCents == 0L) return BigDecimal.ZERO
    val usdToMnt = rate?.toBigDecimalOrNull()?.takeIf { it.signum() > 0 } ?: return null
    return usdCents.toBigDecimal().movePointLeft(2).multiply(usdToMnt)
        .setScale(2, RoundingMode.HALF_UP).setScale(0, RoundingMode.HALF_UP)
}

fun steamPriceMnt(amount: BigDecimal): String =
    String.format(Locale.US, "%,d₮", amount.toBigIntegerExact())

object SteamReminderPlan {
    val zone: ZoneId = ZoneId.of("Asia/Ulaanbaatar")
    private const val MORNING_HOUR = 9

    fun morningReached(now: Instant): Boolean = now.atZone(zone).hour >= MORNING_HOUR

    fun nextAlarm(now: Instant): ZonedDateTime {
        val morning = now.atZone(zone).toLocalDate().atTime(MORNING_HOUR, 0).atZone(zone)
        return if (morning.toInstant().isAfter(now)) morning else morning.plusDays(1)
    }

    fun due(wishlist: SteamWishlist, now: Instant): List<Pair<SteamWish, SteamSale>> =
        wishlist.items.mapNotNull { item ->
            val sale = item.activeSale(now) ?: return@mapNotNull null
            val days = sale.daysLeft(now) ?: return@mapNotNull null
            if (days in 0L..7L) item to sale else null
        }
}
