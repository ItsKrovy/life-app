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
        if (spend.muteWarnings || spend.leftover == null) return "Дансны үлдэгдлээ шинэчлээрэй"
        val advice = spend.wishes.advice
        val leftover = spend.leftover
        val can = spend.canSpend ?: leftover.amount
        return when {
            advice?.leftoverCovers == true -> "«${advice.name}» авахад хүрэлцэнэ"
            advice?.daysToCover != null -> "${Money.format(advice.stillNeeded, spend.currency)} дутуу · Ойролцоогоор ${advice.daysToCover} хоног"
            advice != null && advice.stillNeeded > 0 -> "${Money.format(advice.stillNeeded, spend.currency)} дутуу"
            can > 0 && leftover.expected > 0 ->
                "Зарцуулсан: ${Money.format(leftover.spent, spend.currency)} / Төлөвлөсөн: ${Money.format(leftover.expected, spend.currency)}"
            leftover.daysElapsed > 0 && leftover.spent > leftover.expected -> "Төлөвлөснөөс илүү зарцуулсан"
            else -> "Зарцуулалт төлөвлөгөөний дагуу"
        }
    }

    fun todayHint(spend: SpendSnapshot): String {
        val currency = spend.currency
        return when {
            spend.muteWarnings -> "Дансны үлдэгдлээ шинэчлээрэй"
            !spend.hasHardLimit -> "Өдрийн төсөв тогтоогоогүй"
            spend.todayTotal == 0.0 -> "Өнөөдөр ${Money.format(spend.dailyLimit, currency)} зарцуулж болно"
            spend.todayTotal > spend.dailyLimit && spend.todayCovered -> "Хэтэрсэн зардлыг хуримтлагдсан дүн дааж байна"
            spend.todayTotal > spend.dailyLimit ->
                "Төсвөөс ${Money.format(spend.todayTotal - spend.dailyLimit, currency)}-өөр хэтэрсэн"
            else -> "Өнөөдрийн төсвөөс ${Money.format(spend.dailyLimit - spend.todayTotal, currency)} үлдсэн"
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
            "Үлдэгдэл ÷ ${spend.survival.daysLeft} хоног"
        spend.pace.days == 0 -> null
        else -> "${spend.pace.days} хоногийн дундаж"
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
        "awaiting_balance" -> "Төсвийн хугацаа дууссан"
        "no_setup" -> "Төсвөө хэрхэн төлөвлөх вэ?"
        "daily_only" -> "Өдрийн төсөв"
        else -> if (s.remaining <= 0) {
            "Энэ хугацааны төсөв дууссан"
        } else {
            "Өдөрт ${Money.format(kotlin.math.max(0.0, s.dailySurvival), currency)} зарцуулах боломжтой"
        }
    }

    fun survivalSub(s: Survival, currency: String): String = when (s.status) {
        "awaiting_balance" -> buildString {
            s.endDate?.let { append("Төсөв дууссан огноо: ").append(formatDay(it)).append(". ") }
            append("Вэб хувилбараас дансны үлдэгдлээ шинэчлээрэй.")
        }
        "no_setup" -> "Вэб хувилбарт дансны үлдэгдэл, төсөв дуусах огноогоо оруулаарай. Эсвэл өдрийн төсвөө шууд тогтоож болно."
        "daily_only" -> "Зөвхөн өдрийн төсөв тохируулсан байна."
        else -> if (s.remaining <= 0) {
            "Нийт зарцуулсан дүн: ${Money.format(s.spentThisCycle, currency)}" +
                (if (s.saveThisMonth) " · Хуримтлуулахаар төлөвлөсөн мөнгийг хассан төсөв: " else " · Нийт төсөв: ") +
                Money.format(s.spendable, currency) +
                (s.endDate?.let { " · Дуусах огноо: ${formatDay(it)}" } ?: "") + "."
        } else {
            (if (s.saveThisMonth) "Хуримтлуулахаар төлөвлөсөн мөнгийг хассан төсөв: " else "Нийт төсөв: ") +
                "${Money.format(s.spendable, currency)} · Үлдэгдэл: ${Money.format(s.remaining, currency)}" +
                " · ${s.daysLeft} хоног үлдсэн" +
                (s.endDate?.let { " (${formatDay(it)})" } ?: "")
        }
    }

    fun loanTitle(advice: LoanAdvice): String {
        val name = advice.note.trim().ifEmpty { "Зээлийн төлбөр" }
        return when {
            advice.urgency == "overdue" -> "$name · Төлөх хугацаа ${kotlin.math.abs(advice.daysUntil)} хоногоор хэтэрсэн"
            advice.urgency == "today" -> "$name · Өнөөдөр төлөх"
            advice.daysUntil == 1 -> "$name · Маргааш төлөх"
            else -> "$name · ${advice.daysUntil} хоногийн дараа төлөх"
        }
    }

    fun loanTip(advice: LoanAdvice, currency: String): String {
        val amount = Money.format(advice.amount, currency)
        val due = formatDay(advice.dueDate)
        val setAside = Money.format(advice.dailySetAside, currency)
        return when {
            advice.urgency == "overdue" ->
                "Төлөх дүн: $amount. Аль болох хурдан төлөөрэй. Төлж дуустал зарлагаа багасгаарай."
            advice.leftoverCovers && advice.leftover != null ->
                "Хуримтлагдсан ${Money.format(advice.leftover, currency)} нь $amount-ийн төлбөрт хүрэлцэнэ. Өдрийн төсвөө багасгах шаардлагагүй."
            advice.urgency == "today" ->
                "Боломжтой бол өнөөдөр төлбөрт зориулж $amount тусад нь гаргаарай."
            advice.suggestedDaily != null -> {
                val paceHint = if (advice.suggestedDaily <= 0) {
                    "Дараагийн ${advice.daysLeft} хоногт аль болох бага зарцуулаарай. $amount-ийн төлбөрөө бэлдэхийн тулд өдөрт ойролцоогоор $setAside хэмнэх хэрэгтэй. Төлөх огноо: $due."
                } else {
                    "Дараагийн ${advice.daysLeft} хоногт өдөрт ойролцоогоор ${Money.format(advice.suggestedDaily, currency)} зарцуулж, $setAside тусад нь гаргаарай. Ингэснээр $amount-ийн төлбөрөө төлөх хугацаанд нь бэлдэнэ ($due)."
                }
                paceHint
            }
            else -> "$amount-ийн төлбөрөө бэлдэхийн тулд дараагийн ${advice.daysLeft} хоногт өдөр бүр ойролцоогоор $setAside тусад нь гаргаарай. Төлөх огноо: $due."
        }
    }

    fun loanTone(tone: String): Tone = when (tone) {
        "bad" -> Tone.Bad
        "warn" -> Tone.Warn
        else -> Tone.Neutral
    }

    fun wishTip(advice: WishAdvice, currency: String): String {
        val name = advice.name.trim().ifEmpty { "Хүссэн зүйл" }
        val amount = Money.format(advice.amount, currency)
        val saved = advice.leftover?.let { Money.format(it, currency) }
        val needed = if (advice.stillNeeded > 0) Money.format(advice.stillNeeded, currency) else null
        return when {
            advice.leftoverCovers && saved != null -> "Хуримтлагдсан $saved нь «$name» авахад хүрэлцэнэ."
            saved != null && needed != null && advice.daysToCover != null ->
                "«$name» авахад $amount хэрэгтэй. Одоогоор $saved хуримтлагдсан бөгөөд $needed дутуу байна. Ойролцоогоор ${advice.daysToCover} хоногийн дараа авах боломжтой."
            needed != null && advice.daysToCover != null ->
                "«$name» авахад $amount хэрэгтэй. Ойролцоогоор ${advice.daysToCover} хоногийн дараа авах боломжтой."
            saved != null && needed != null -> "«$name» авахад $amount хэрэгтэй. Одоогоор $saved хуримтлагдсан, $needed дутуу байна."
            else -> "«$name» авахад $amount хэрэгтэй."
        }
    }

    fun paceBanner(spend: SpendSnapshot): PaceBannerCopy {
        val currency = spend.currency
        if (spend.needsSetup) {
            return PaceBannerCopy(
                Tone.Neutral,
                "Өдрийн төсөв тогтоогоогүй",
                "Дансны үлдэгдэл, төсөв дуусах огноогоо оруулаарай. Эсвэл өдрийн төсвөө шууд тогтоож болно.",
            )
        }
        if (spend.muteWarnings) {
            return PaceBannerCopy(
                Tone.Neutral,
                "Зарцуулалтын анхааруулгыг түр зогсоосон",
                "Төсвийн хугацаа дууссан байна. Дансны үлдэгдэл, төсөв дуусах шинэ огноогоо оруулаарай.",
            )
        }
        if (spend.survival.status == "active" && spend.dailyLimit <= 0) {
            return PaceBannerCopy(
                Tone.Bad,
                "Зарцуулах мөнгө үлдээгүй",
                "Төсөв дууссан байна. Дансанд мөнгө нэмэгдэхэд үлдэгдлээ шинэчлээрэй.",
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
            val extra = if (prior > 0) " Өмнөх $prior хоногт төсвөөсөө бага зарцуулсан." else ""
            val left = if (leftoverAmt > 0) " Хуримтлагдсан дүн: ${Money.format(leftoverAmt, currency)}." else ""
            return PaceBannerCopy(
                Tone.Warn,
                "Хэтэрсэн зардлыг хуримтлагдсан дүн дааж байна.",
                "Өнөөдрийн ${Money.format(limit, currency)}-ийн төсвөөс ${Money.format(today - limit, currency)}-өөр хэтэрсэн.$extra Өдрийн дундаж зарлага: ${Money.format(avg, currency)}.$left",
            )
        }
        if (overallRecover > 0) {
            val cashLimited = overallRecover > recoveryDaysForOver(spendingDeficit, plan)
            val horizon = if (spend.survival.status == "active" && overallRecover >= spend.survival.daysLeft) {
                " Зөрүүг нөхөхөд төсвийн үлдсэн хугацаа хүрэлцэхгүй."
            } else ""
            val zero = Money.format(0.0, currency)
            return PaceBannerCopy(
                if (overToday) Tone.Bad else Tone.Warn,
                if (cashLimited) "Өдрийн төсөвтөө багтахын тулд $overallRecover хоног зарлага гаргахгүй байх хэрэгтэй"
                else "Өдрийн дундаж: ${Money.format(average, currency)} · Зөрүүг нөхөхийн тулд $overallRecover хоног зарлага гаргахгүй байх хэрэгтэй",
                if (cashLimited) "Өдөрт ${Money.format(plan, currency)} зарцуулахад нийт ${Money.format(cashDeficit, currency)} дутуу байна. Энэ тооцоо нь өдөрт $zero зарцуулна гэж үзсэн. Зарлага гаргахгүй байлаа ч дансны үлдэгдэл нэмэгдэхгүй.$horizon"
                else "Өдрийн төсөв: ${Money.format(plan, currency)}. $windowDays хоногт нийт ${Money.format(windowSpent, currency)} зарцуулсан байна. Төлөвлөсөн нийт дүнгээс ${Money.format(deficit, currency)}-өөр хэтэрсэн байна. Энэ тооцоо нь өдөрт $zero зарцуулна гэж үзсэн.$horizon",
            )
        }
        if (underPace) {
            val headroom = plan - average
            val liveOver = if (overToday) " Өнөөдөр төсвөөс ${Money.format(today - limit, currency)}-өөр хэтэрсэн." else ""
            return PaceBannerCopy(
                if (overToday) Tone.Warn else Tone.Good,
                "Өдрийн дундаж зарлага: ${Money.format(average, currency)}",
                "Сүүлийн $windowDays хоногт өдрийн ${Money.format(plan, currency)}-ийн төсвөөс дунджаар ${Money.format(headroom, currency)}-өөр бага зарцуулсан.$liveOver",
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
