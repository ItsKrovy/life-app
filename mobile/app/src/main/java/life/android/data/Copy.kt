package life.android.data

enum class Tone { Default, Accent, Good, Warn, Bad, Neutral }

data class PaceBannerCopy(
    val tone: Tone,
    val title: String,
    val sub: String,
)

object Copy {
    fun leftoverValue(spend: SpendSnapshot): String {
        val amount = spend.canSpend
        return if (amount == null || spend.leftover == null) "—" else Money.format(amount, spend.currency)
    }

    fun leftoverHint(spend: SpendSnapshot): String {
        if (spend.muteWarnings || spend.leftover == null) return "Одоогийн үлдэгдлээ шинэчилнэ үү"
        val advice = spend.wishes.advice
        val leftover = spend.leftover
        val can = spend.canSpend ?: leftover.amount
        return when {
            advice?.leftoverCovers == true -> "${advice.name}-ийг хамардаг"
            advice?.daysToCover != null -> "${Money.format(advice.stillNeeded, spend.currency)} илүү · ~${pluralDays(advice.daysToCover)}"
            advice != null && advice.stillNeeded > 0 -> "${Money.format(advice.stillNeeded, spend.currency)} илүү"
            can > 0 && leftover.expected > 0 ->
                "${Money.format(leftover.spent, spend.currency)}-ийн ${Money.format(leftover.expected, spend.currency)} төлөвлөсөн"
            leftover.daysElapsed > 0 && leftover.spent > leftover.expected -> "Зорилгоос хэтэрсэн хурд"
            else -> "Зорилгосон хурдтайгаар"
        }
    }

    fun todayHint(spend: SpendSnapshot): String {
        val currency = spend.currency
        return when {
            spend.muteWarnings -> "Одоогийн үлдэгдлээ шинэчилнэ үү"
            !spend.hasHardLimit -> "Өдрийн хязгааргүй"
            spend.todayTotal == 0.0 -> "${Money.format(spend.dailyLimit, currency)} дээр амьд үлдэх"
            spend.todayTotal > spend.dailyLimit && spend.todayCovered -> "Өнөөдрийн хэтрэлтийг илүүдэл нөхнө"
            spend.todayTotal > spend.dailyLimit ->
                "${Money.format(spend.todayTotal - spend.dailyLimit, currency)} давсан"
            else -> "${Money.format(spend.dailyLimit - spend.todayTotal, currency)} өнөөдөр явсан"
        }
    }

    fun todayTone(spend: SpendSnapshot): Tone = when {
        spend.muteWarnings || !spend.hasHardLimit -> Tone.Accent
        spend.todayTotal > spend.dailyLimit && spend.todayCovered -> Tone.Warn
        spend.todayTotal > spend.dailyLimit -> Tone.Bad
        spend.todayTotal > spend.dailyLimit * 0.85 -> Tone.Warn
        else -> Tone.Accent
    }

    fun surviveLabel(spend: SpendSnapshot): String =
        if (spend.survival.status == "active") "Өдөрт зарцуулж болох дүн" else "Өдрийн дундаж"

    fun surviveValue(spend: SpendSnapshot): String {
        val currency = spend.currency
        return if (spend.survival.status == "active") {
            Money.format(kotlin.math.max(0.0, spend.survival.dailySurvival), currency)
        } else {
            Money.format(spend.pace.average, currency)
        }
    }

    fun surviveHint(spend: SpendSnapshot): String? = when {
        spend.survival.status == "active" ->
            "үлдсэн ÷ ${spend.survival.daysLeft} өдөр${if (spend.survival.daysLeft == 1) "" else "s"}"
        spend.pace.days == 0 -> null
        else -> pluralDays(spend.pace.days)
    }

    fun surviveTone(spend: SpendSnapshot): Tone = when {
        spend.survival.status == "active" && spend.survival.remaining <= 0 -> Tone.Bad
        spend.survival.status == "active" -> Tone.Good
        spend.muteWarnings || !spend.hasHardLimit || spend.pace.days == 0 -> Tone.Default
        spend.pace.average > spend.dailyLimit -> Tone.Bad
        spend.pace.average > spend.dailyLimit * 0.85 -> Tone.Warn
        else -> Tone.Good
    }

    fun survivalTitle(s: Survival, currency: String): String = when (s.status) {
        "awaiting_balance" -> "Дуусах огноо өнгөрсөн"
        "no_setup" -> "Та төсвийг хэрхэн гаргахыг хүсч байна уу?"
        "daily_only" -> "Өдөр тутмын дутуу хэмжээ"
        else -> if (s.remaining <= 0) {
            "Цувралын төсөв дууссан"
        } else {
            "Өдөрт дор хаяж ${Money.format(kotlin.math.max(0.0, s.dailySurvival), currency)} амьд үлдэх"
        }
    }

    fun survivalSub(s: Survival, currency: String): String = when (s.status) {
        "awaiting_balance" -> buildString {
            append("Дууссан")
            s.endDate?.let { append(" ").append(formatDay(it)) }
            append(". Веб хаб дээр шинэ өнөөгийн тэнцвэрт байдлыг тогтооно.")
        }
        "no_setup" -> "Одоогийн үлдэгдэл + эцсийн өдөр эсвэл өдөр тутмын дутуу хэмжээг вэб төв дээр тохируулна уу."
        "daily_only" -> "Зөвхөн өдрийн хязгаарлалт."
        else -> if (s.remaining <= 0) {
            "Та ${Money.format(s.spentThisCycle, currency)}-ийн ${Money.format(s.spendable, currency)}-ийг зарцуулсан" +
                (if (s.saveThisMonth) " spendable" else "") +
                (s.endDate?.let { " — end date ${formatDay(it)}" } ?: "") + "."
        } else {
            "${Money.format(s.remaining, currency)} ${Money.format(s.spendable, currency)}-ээс зүүн талд" +
                (if (s.saveThisMonth) " spendable" else "") +
                " · ${pluralDays(s.daysLeft)} хүртэл ${s.endDate?.let { formatDay(it) } ?: "the end date"}"
        }
    }

    fun loanTitle(advice: LoanAdvice): String {
        val name = advice.note.trim().ifEmpty { "Зээлийн төлөлт" }
        return when {
            advice.urgency == "overdue" -> "${name} бол ${pluralDays(kotlin.math.abs(advice.daysUntil))} хугацаа өнгөрч байна"
            advice.urgency == "today" -> "${name} өнөөдөр гарах ёстой"
            advice.daysUntil == 1 -> "${name} маргааш болно"
            else -> "${name} нь ${pluralDays(advice.daysUntil)}-д төлөх ёстой"
        }
    }

    fun loanTip(advice: LoanAdvice, currency: String): String {
        val amount = Money.format(advice.amount, currency)
        val due = formatDay(advice.dueDate)
        val setAside = Money.format(advice.dailySetAside, currency)
        return when {
            advice.urgency == "overdue" ->
                "${amount}-ийг аль болох хурдан төлнө үү. Энэ нь цэвэрлэгдэх хүртэл аль болох бага зарцуул."
            advice.leftoverCovers && advice.leftover != null ->
                "Таны үлдсэн ${Money.format(advice.leftover, currency)} нь энэ ${amount} төлбөрийг аль хэдийн хамарсан - зардал буурах шаардлагагүй."
            advice.urgency == "today" ->
                "Хэрэв боломжтой бол өнөөдөр ${amount}-ийг нөөцлөөрэй."
            advice.suggestedDaily != null -> {
                val paceHint = if (advice.suggestedDaily <= 0) {
                    "Үүнийг төлөхын тулд дараагийн ${pluralDays(advice.daysLeft)}-д аль болох бага зарцуул - өдөрт ердийнхээс ${setAside}-ийн талаар бага зарцуул, ингэснээр та ${amount}-ийн ${due}-ийг олж авах болно."
                } else {
                    "Та дараагийн ${pluralDays(advice.daysLeft)}-д үүнийг төлөхөд бага зарцуулж болно - өдөрт ойролцоогоор ${Money.format(advice.suggestedDaily, currency)} (Өдөрт ${setAside}-г орхиод) тиймээс та ${amount}-ийг ${due}-ээр авах болно."
                }
                paceHint
            }
            else -> "Дараагийн ${pluralDays(advice.daysLeft)}-д ${amount}-ийг ${due} дээр төлөхөөр өдөрт ойролцоогоор ${setAside} зарцуулна уу."
        }
    }

    fun loanTone(tone: String): Tone = when (tone) {
        "bad" -> Tone.Bad
        "warn" -> Tone.Warn
        else -> Tone.Neutral
    }

    fun wishTip(advice: WishAdvice, currency: String): String {
        val name = advice.name.trim().ifEmpty { "this" }
        val amount = Money.format(advice.amount, currency)
        val saved = advice.leftover?.let { Money.format(it, currency) }
        val needed = if (advice.stillNeeded > 0) Money.format(advice.stillNeeded, currency) else null
        return when {
            advice.leftoverCovers && saved != null -> "${saved} үлдэгдэл нь ${name}-ийг хамардаг."
            saved != null && needed != null && advice.daysToCover != null ->
                "${amount}-ийн ${saved} нь ${name} руу чиглэсэн. ${needed} ${pluralDays(advice.daysToCover)}-ийн талаар илүү дэлгэрэнгүй."
            needed != null && advice.daysToCover != null ->
                "$name needs $amount — about ${pluralDays(advice.daysToCover)}."
            saved != null && needed != null -> "${amount}-ийн ${saved} нь ${name} руу чиглэсэн. ${needed} илүү."
            else -> "${name}-д ${amount} хэрэгтэй."
        }
    }

    fun paceBanner(spend: SpendSnapshot): PaceBannerCopy {
        val currency = spend.currency
        if (spend.needsSetup) {
            return PaceBannerCopy(
                Tone.Neutral,
                "Өдрийн хязгаар тогтоогоогүй",
                "Одоогийн үлдэгдэл + эцсийн өдөр эсвэл өдөр тутмын дутуу хэмжээг тогтооно.",
            )
        }
        if (spend.muteWarnings) {
            return PaceBannerCopy(
                Tone.Neutral,
                "Арилжааны анхааруулга зогсоогджээ",
                "Төгсөх хугацаа өнгөрчээ. Шинэ одоогийн тэнцвэр, төгсөх өдрийг тохируулах.",
            )
        }
        if (spend.survival.status == "active" && spend.dailyLimit <= 0) {
            return PaceBannerCopy(
                Tone.Bad,
                "зарцуулах үлдэгдэл үлдээгүй",
                "Таны амьд үлдэх төсөв дууссан. Илүү мөнгө ирэхэд үлдэгдлээ шинэчлээрэй.",
            )
        }
        val pace = spend.pace
        val buffer = spend.leftover
        val today = spend.todayTotal
        val limit = spend.dailyLimit
        val windowDays = if (buffer != null && buffer.daysElapsed > 0) buffer.daysElapsed else pace.days
        val windowSpent = if (buffer != null && buffer.daysElapsed > 0) buffer.spent else pace.total
        val plan = if (buffer != null && buffer.daysElapsed > 0) buffer.dailyPlan else limit
        val average = if (windowDays > 0) windowSpent / windowDays else 0.0
        val spendingDeficit = kotlin.math.max(0.0, windowSpent - plan * windowDays)
        val cashDeficit = buffer?.cashDeficit ?: 0.0
        val deficit = kotlin.math.max(spendingDeficit, cashDeficit)
        val overallRecover = recoveryDaysForOver(deficit, plan)
        val overToday = today > limit && limit > 0
        val underPace = windowDays > 0 && plan > 0 && overallRecover == 0
        val leftoverAmt = buffer?.amount ?: kotlin.math.max(0.0, pace.allowed - pace.total)

        val covered = if (buffer != null && buffer.daysElapsed > 0) {
            windowDays > 1 && buffer.expected > 0 && windowSpent <= buffer.expected && cashDeficit <= 0.0
        } else spend.todayCovered
        if (overToday && covered) {
            val prior = kotlin.math.max(0, windowDays - 1)
            val avg = if (windowDays > 0) windowSpent / windowDays else today
            val extra = if (prior > 0) " Өмнөх $prior хоногт бага зарцуулсан." else ""
            val left = if (leftoverAmt > 0) " Илүүдэл ${Money.format(leftoverAmt, currency)}." else ""
            return PaceBannerCopy(
                Tone.Warn,
                "Өнөөдрийн хэтрэлтийг өмнөх өдрүүдийн илүүдэл нөхөж байна",
                "Өнөөдөр ${Money.format(limit, currency)}-ийн төсвөөс ${Money.format(today - limit, currency)}-өөр хэтэрсэн.$extra Дундаж нь өдөрт ${Money.format(avg, currency)}.$left",
            )
        }
        if (overallRecover > 0) {
            val cashLimited = overallRecover > recoveryDaysForOver(spendingDeficit, plan)
            val horizon = if (spend.survival.status == "active" && overallRecover >= spend.survival.daysLeft) {
                " Төсвөө нөхөх хугацаа энэ мөчлөгөөс хэтэрнэ."
            } else ""
            val zero = Money.format(0.0, currency)
            return PaceBannerCopy(
                if (overToday) Tone.Bad else Tone.Warn,
                if (cashLimited) "Үлдсэн өдрүүдийн төсвийг хангахад ${pluralDays(overallRecover)} $zero зарцуулах шаардлагатай"
                else "Дундаж ${Money.format(average, currency)}/өдөр · Төсвөө нөхөхөд ${pluralDays(overallRecover)} $zero зарцуулах шаардлагатай",
                if (cashLimited) "Өдөрт ${Money.format(plan, currency)} зарцуулах төлөвлөгөөг хангахад ${Money.format(cashDeficit, currency)} дутуу. Тооцоонд нэмэлт зарлага ороогүй. Хүлээснээр үлдэгдэл нэмэгдэхгүй.$horizon"
                else "$windowDays хоногт ${Money.format(windowSpent, currency)} зарцуулсан. Энэ нь ${Money.format(plan, currency)}/өдрийн төсвөөс ${Money.format(deficit, currency)}-өөр их. Тооцоонд нэмэлт зарлага ороогүй.$horizon",
            )
        }
        if (underPace) {
            val headroom = plan - average
            val liveOver = if (overToday) " Өнөөдрийн зарлага төсвөөс ${Money.format(today - limit, currency)}-өөр хэтэрсэн." else ""
            return PaceBannerCopy(
                if (overToday) Tone.Warn else Tone.Good,
                "Өдрийн дундаж зарлага ${Money.format(average, currency)}",
                "$windowDays хоногийн дундаж зарлага ${Money.format(plan, currency)}/өдрийн төсвөөс ${Money.format(headroom, currency)}-өөр бага.$liveOver",
            )
        }
        return PaceBannerCopy(
            Tone.Neutral,
            if (limit > 0) "Өдөрт зарцуулж болох дүн: ${Money.format(limit, currency)}" else "Өдрийн төсөв тохируулаагүй",
            "",
        )
    }

    private fun recoveryDaysForOver(over: Double, dailyLimit: Double): Int {
        if (dailyLimit <= 0 || over <= 0) return 0
        val days = over / dailyLimit
        return kotlin.math.max(0, kotlin.math.ceil(days - Math.ulp(1.0) * kotlin.math.max(1.0, days) * 4).toInt())
    }
}
