package life.android.data

import java.time.LocalDate
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

object BillCopy {
    private val periodDate = DateTimeFormatter.ofPattern("M-р сарын d", MONGOLIAN_LOCALE)
    private val refillTime = DateTimeFormatter.ofPattern("M-р сарын d HH:mm", MONGOLIAN_LOCALE)
        .withZone(ZoneId.of("Asia/Ulaanbaatar"))

    fun fxWarning(status: FxStatus?): String? = when {
        status == null -> null
        status.lastSuccessfulRefreshAt == null -> "Валютын ханш алга. Гадаад валютаарх төлбөрийн дүнг тооцох боломжгүй."
        status.isStale -> "Валютын ханш · Хамгийн сүүлд шинэчилсэн: ${status.staleDays} хоногийн өмнө"
        else -> null
    }

    fun nextLine(advice: BillAdvice?): String? = advice?.next?.let {
        val amount = it.amount?.let { amount -> Money.format(amount, "MNT") } ?: "Дүнг тооцоолоогүй"
        val estimated = it.estimatedAt?.let { at -> runCatching { refillTime.format(Instant.parse(at)) }.getOrNull() }
        if (estimated != null) "Дараагийн нөхөлтийн тооцоо: ${it.name} · $estimated · $amount"
        else "Дараагийн төлбөр: ${it.name} · ${formatDay(it.nextDue)} · $amount"
    }

    fun periodLine(start: String?, end: String?): String? {
        val startDate = start?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return null
        val endDate = end?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return null
        val left = startDate.format(periodDate)
        val right = endDate.format(periodDate)
        return if (startDate.year == endDate.year) {
            "Хамрах хугацаа: ${endDate.year} оны $left – $right"
        } else {
            "Хамрах хугацаа: ${startDate.year} оны $left – ${endDate.year} оны $right"
        }
    }

    fun warning(advice: BillAdvice?): String? {
        if (advice == null || advice.markedCount == 0) return null
        val first = advice.marked.firstOrNull()
        val whenDue = when (first?.daysUntil) {
            null -> "Тэмдэглэсэн төлбөр"
            in Int.MIN_VALUE..-1 -> "Тэмдэглэсэн төлбөрийн хугацаа хэтэрсэн"
            0 -> "Тэмдэглэсэн төлбөрийг өнөөдөр төлнө"
            1 -> "Тэмдэглэсэн төлбөрийг маргааш төлнө"
            else -> "Тэмдэглэсэн төлбөрийг ${first.daysUntil} хоногийн дараа төлнө"
        }
        val unfunded = advice.marked.filter { (it.shortfall ?: 0.0) > 0 }
        val missed = unfunded.firstOrNull { it.achievableByDue == false }
        return when {
            advice.shortfall == null || advice.marked.size != advice.markedCount || advice.marked.any { it.coverage == "unknown" } ->
                "$whenDue. Төлбөрт хүрэлцэх эсэхийг тооцохын тулд төгрөгийн үлдэгдэл, валютын ханшаа шинэчилнэ үү."
            advice.shortfall == 0.0 ->
                "$whenDue. Төлбөрүүдийг хасвал ${Money.format(advice.spendableAfterBills ?: advice.safeToSpend ?: 0.0, "MNT")} зарцуулж болно."
            missed != null ->
                "${missed.name}: Нэмэлт зарлага гаргахгүй байсан ч бүх төлбөрийг хугацаанд нь төлөхөд ${Money.format(advice.shortfall, "MNT")} дутуу байна."
            advice.zeroSpendDays != null && unfunded.isNotEmpty() && unfunded.all { it.achievableByDue == true } && advice.fundingEnd != null ->
                "$whenDue. Өдрийн төсөв хэвээр, ${advice.fundingEnd} хүртэл нэмэлт зарлага гаргахгүй гэж үзвэл ${advice.zeroSpendDays} хоног зарлагагүй байхад тэмдэглэсэн төлбөрүүдийг хугацаанд нь төлөх боломжтой."
            advice.dailyPlan == null || advice.dailyPlan <= 0.0 ->
                "Төлбөрүүдэд ${Money.format(advice.shortfall, "MNT")} дутуу. Хэдэн хоног шаардлагатайг тооцохын тулд өдрийн төсөв тогтооно уу."
            else ->
                "Төлбөрт хүрэлцэх эсэхийг тогтоохын тулд мөчлөгийн үлдэгдэл, дуусах огноог оруулна уу. Тооцоонд ирээдүйн орлого ороогүй."
        }
    }

    fun reservedFundLine(advice: BillAdvice?): String? {
        val fund = advice?.reservedFund ?: return null
        return when (fund.status) {
            "no_cycle" -> "Нөөцөлсөн санг тооцохын тулд төсвийн мөчлөг эхлүүлнэ үү."
            "incomplete" -> "Валютын ханш байхгүй тул Нөөцөлсөн сангийн тооцоо дутуу байна."
            else -> {
                val required = fund.required ?: return "Нөөцөлсөн сангийн тооцоо алга."
                val funded = fund.funded
                val shortfall = fund.shortfall
                buildString {
                    append("Нөөцөлсөн сан: ${Money.format(required, "MNT")} нөөцлөх шаардлагатай")
                    if (funded != null) append(" · ${Money.format(funded, "MNT")} нөөцөлсөн")
                    if (shortfall != null) append(" · ${Money.format(shortfall, "MNT")} дутуу")
                    if (fund.drawn != null) append(" · ${Money.format(fund.drawn, "MNT")} сангаас татсан")
                }
            }
        }
    }
}
