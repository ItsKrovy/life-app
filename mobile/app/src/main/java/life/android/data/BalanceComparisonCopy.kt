package life.android.data

import java.time.LocalDate
import java.time.format.DateTimeFormatter

object BalanceComparisonCopy {
    private val dayFormat = DateTimeFormatter.ofPattern("yyyy.MM.dd", MONGOLIAN_LOCALE)

    fun date(value: String?): String = value?.let {
        runCatching { LocalDate.parse(it).format(dayFormat) }.getOrDefault(it)
    } ?: "—"

    fun fact(comparison: BalanceComparison, point: BalanceComparisonPoint, currency: String, cycle: Boolean): String {
        val balance = point.balance
        val current = comparison.currentBalance
        val gap = point.gap
        if (point.status != "available" || balance == null || current == null || gap == null) {
            return when (point.status) {
                "no_active_cycle" -> "Өнөөнийг өөрийн түүхтэй харьцуулах тэнцлийн цикл эхлүүлнэ үү."
                "shorter_cycle" -> "Өмнөх цикл ${point.cycleDay} өдрөөс өмнө дууссан. Санах циклийн тохирох өдөр байхгүй."
                "before_reset" -> "Энэ өдөр бол төлөвлөлтийн цонхны дахин тохируулгын өмнөх өдөр юм. Түүний тэнцвэрт байдал хадгалагдаагүй."
                else -> if (cycle) "Өмнөх мөчлөгийн нийцсэн өдрийн тэнцлийн түүх одоогоор байхгүй."
                    else "${date(point.date)}-ийн хувьд банкны үлдэгдэл бүртгэгдээгүй байна."
            }
        }
        if (point.source == "bank") {
            return "Таны ${date(point.date)} дээр хамгийн сүүлд мэдээлсэн банкны үлдэгдэл нь ${Money.format(balance, currency, precise = true)} байсан."
        }
        val relation = when {
            gap > 0 -> "илүү өндөр"
            gap < 0 -> "түүнээс бага"
            else -> "адил"
        }
        return "Таны ${date(point.date)}-ийн зарцуулалтын тооцоолол ${Money.format(balance, currency)} байсан бөгөөд энэ нь ${relation} буюу ${Money.format(current, currency)}-ийн өнөөгийн тооцоо юм."
    }

    fun potential(comparison: BalanceComparison, point: BalanceComparisonPoint, currency: String): String? {
        if (point.status != "available" || (point.gap ?: 0.0) <= 0) return null
        val days = point.zeroSpendDays ?: return "Нутгийн зардалтай тооцооллогод өдөр тутмын эерэг төлөвлөгөө хэрэгтэй."
        val limit = if (point.exceedsCycle) " Энэ нь энэ мөчлөгийн бүрэн үлдсэн ${pluralDays(comparison.fullDaysLeft)}-г давсан үзүүлэлт юм." else ""
        return "Энэ зөрүү нь таны одоогийн ${Money.format(comparison.dailyPlan, currency)} / өдрийн төлөвлөгөөний хувьд ${pluralDays(days)}-ийн нөлөөний зардалтай тэнцүү юм.${limit}-ийн нөлөөний зардалтай өдрүүд нь бэлэн мөнгө хадгалагддаг; тэд таны одоогийн тэнцлийг нэмэгдүүлэхгүй."
    }

    fun note(comparison: BalanceComparison): String = if (comparison.basis == "bank")
        "Банкны үлдэгдэл нь SMS-ээс ирдэг. Таны SMS-ийн хязгаараас доош гүйлгээ дараагийн үлдэгдлийн тайланг хүртэл алга байж болно."
        else "Хуучин зарцуулалтын тэнцэл нь хадгалагдсан циклээс сэргээн босгосон тооцоо бөгөөд засварлалтаар өөрчлөгдөж болно. Засварлагдсан банкны түүх шинэ SMS-ээс эхэлдэг; өглөөний ажил нь өдөр тутмын бүртгэлийг хадгалдаг."
}
