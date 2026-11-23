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
        if (spend.muteWarnings || spend.leftover == null) return "Set a new current balance"
        val advice = spend.wishes.advice
        val leftover = spend.leftover
        val can = spend.canSpend ?: leftover.amount
        return when {
            advice?.leftoverCovers == true -> "Covers ${advice.name}"
            advice?.daysToCover != null -> "${Money.format(advice.stillNeeded, spend.currency)} more · ~${pluralDays(advice.daysToCover)}"
            advice != null && advice.stillNeeded > 0 -> "${Money.format(advice.stillNeeded, spend.currency)} more"
            can > 0 && leftover.expected > 0 ->
                "${Money.format(leftover.spent, spend.currency)} of ${Money.format(leftover.expected, spend.currency)} planned"
            leftover.daysElapsed > 0 && leftover.spent > leftover.expected -> "Over planned pace"
            else -> "On planned pace"
        }
    }

    fun todayHint(spend: SpendSnapshot): String {
        val currency = spend.currency
        return when {
            spend.muteWarnings -> "Set a new current balance"
            !spend.hasHardLimit -> "No daily limit"
            spend.todayTotal == 0.0 -> "Survive on ${Money.format(spend.dailyLimit, currency)}"
            spend.todayTotal > spend.dailyLimit && spend.todayCovered -> "Over today — leftover covers it"
            spend.todayTotal > spend.dailyLimit ->
                "${Money.format(spend.todayTotal - spend.dailyLimit, currency)} over"
            else -> "${Money.format(spend.dailyLimit - spend.todayTotal, currency)} left today"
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
        if (spend.survival.status == "active") "Survive on" else "Daily average"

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
            "Remaining ÷ ${spend.survival.daysLeft} day${if (spend.survival.daysLeft == 1) "" else "s"}"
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
        "awaiting_balance" -> "End date has passed"
        "no_setup" -> "How do you want to budget?"
        "daily_only" -> "Default daily amount"
        else -> if (s.remaining <= 0) {
            "Cycle budget depleted"
        } else {
            "At least ${Money.format(kotlin.math.max(0.0, s.dailySurvival), currency)}/day to survive"
        }
    }

    fun survivalSub(s: Survival, currency: String): String = when (s.status) {
        "awaiting_balance" -> buildString {
            append("Ended")
            s.endDate?.let { append(" ").append(formatDay(it)) }
            append(". Set a new current balance on the web hub.")
        }
        "no_setup" -> "Current balance + end date, or a default daily amount — set it on the web hub."
        "daily_only" -> "Daily limit only."
        else -> if (s.remaining <= 0) {
            "You've spent ${Money.format(s.spentThisCycle, currency)} of ${Money.format(s.spendable, currency)}" +
                (if (s.saveThisMonth) " spendable" else "") +
                (s.endDate?.let { " — end date ${formatDay(it)}" } ?: "") + "."
        } else {
            "${Money.format(s.remaining, currency)} left of ${Money.format(s.spendable, currency)}" +
                (if (s.saveThisMonth) " spendable" else "") +
                " · ${pluralDays(s.daysLeft)} until ${s.endDate?.let { formatDay(it) } ?: "the end date"}"
        }
    }

    fun loanTitle(advice: LoanAdvice): String {
        val name = advice.note.trim().ifEmpty { "Loan payment" }
        return when {
            advice.urgency == "overdue" -> "$name is ${pluralDays(kotlin.math.abs(advice.daysUntil))} overdue"
            advice.urgency == "today" -> "$name is due today"
            advice.daysUntil == 1 -> "$name is due tomorrow"
            else -> "$name is due in ${pluralDays(advice.daysUntil)}"
        }
    }

    fun loanTip(advice: LoanAdvice, currency: String): String {
        val amount = Money.format(advice.amount, currency)
        val due = formatDay(advice.dueDate)
        val setAside = Money.format(advice.dailySetAside, currency)
        return when {
            advice.urgency == "overdue" ->
                "Pay $amount as soon as you can. Spend as little as possible until it's cleared."
            advice.leftoverCovers && advice.leftover != null ->
                "Your leftover ${Money.format(advice.leftover, currency)} already covers this $amount payment — no need to cut spending."
            advice.urgency == "today" ->
                "Set aside $amount today if you can so you can pay it off."
            advice.suggestedDaily != null -> {
                val paceHint = if (advice.suggestedDaily <= 0) {
                    "Spend as little as you can for the next ${pluralDays(advice.daysLeft)} to pay this off — about $setAside less per day than usual so you have $amount by $due."
                } else {
                    "You can spend less for the next ${pluralDays(advice.daysLeft)} to pay this off — about ${Money.format(advice.suggestedDaily, currency)}/day (set aside $setAside/day) so you have $amount by $due."
                }
                paceHint
            }
            else -> "Set aside about $setAside/day for the next ${pluralDays(advice.daysLeft)} to pay $amount on $due."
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
            advice.leftoverCovers && saved != null -> "$saved leftover covers $name."
            saved != null && needed != null && advice.daysToCover != null ->
                "$saved of $amount toward $name. $needed more — about ${pluralDays(advice.daysToCover)}."
            needed != null && advice.daysToCover != null ->
                "$name needs $amount — about ${pluralDays(advice.daysToCover)}."
            saved != null && needed != null -> "$saved of $amount toward $name. $needed more."
            else -> "$name needs $amount."
        }
    }

    fun paceBanner(spend: SpendSnapshot): PaceBannerCopy {
        val currency = spend.currency
        if (spend.needsSetup) {
            return PaceBannerCopy(
                Tone.Neutral,
                "No daily limit yet",
                "Set a current balance + end date, or a default daily amount.",
            )
        }
        if (spend.muteWarnings) {
            return PaceBannerCopy(
                Tone.Neutral,
                "Recovery warnings paused",
                "End date has passed. Set a new current balance and end date.",
            )
        }
        if (spend.survival.status == "active" && spend.dailyLimit <= 0) {
            return PaceBannerCopy(
                Tone.Bad,
                "No spendable balance left",
                "Your survive-on budget is depleted. Update your balance when more money arrives.",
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
            val extra = if (prior > 0) ", but you spent little or nothing across the previous ${pluralDays(prior)}" else ""
            val left = if (leftoverAmt > 0) " · ${Money.format(leftoverAmt, currency)} leftover" else ""
            return PaceBannerCopy(
                Tone.Warn,
                "You spent over the survive-on budget, but quieter days cover it",
                "Today is ${Money.format(today - limit, currency)} over the ${Money.format(limit, currency)} cap$extra. Average is still ${Money.format(avg, currency)}/day$left.",
            )
        }
        if (overallRecover > 0) {
            val cashLimited = overallRecover > recoveryDaysForOver(spendingDeficit, plan)
            val horizon = if (spend.survival.status == "active" && overallRecover >= spend.survival.daysLeft) {
                " Recovery extends beyond this balance window."
            } else ""
            return PaceBannerCopy(
                if (overToday) Tone.Bad else Tone.Warn,
                if (cashLimited) "Need ${pluralDays(overallRecover)} at ${Money.format(0.0, currency)} to cover the remaining plan"
                else "Average is ${Money.format(average, currency)}/day — need ${pluralDays(overallRecover)} at ${Money.format(0.0, currency)} to recover",
                if (cashLimited) "Cash is ${Money.format(cashDeficit, currency)} short of funding future days at the ${Money.format(plan, currency)}/day plan. Assumes no further spending; waiting does not add money.$horizon"
                else "${Money.format(windowSpent, currency)} over ${pluralDays(windowDays)} · ${Money.format(deficit, currency)} above the ${Money.format(plan, currency)}/day plan. Assumes no further spending.$horizon",
            )
        }
        if (underPace) {
            val headroom = plan - average
            val liveOver = if (overToday) " Today is ${Money.format(today - limit, currency)} above the live survive-on budget." else ""
            return PaceBannerCopy(
                if (overToday) Tone.Warn else Tone.Good,
                "You're averaging ${Money.format(average, currency)}/day",
                "${Money.format(headroom, currency)} under ${Money.format(plan, currency)}/day plan over ${pluralDays(windowDays)}.$liveOver",
            )
        }
        return PaceBannerCopy(
            Tone.Neutral,
            if (limit > 0) "Survive on: ${Money.format(limit, currency)}" else "Survive on: not set",
            "",
        )
    }

    private fun recoveryDaysForOver(over: Double, dailyLimit: Double): Int {
        if (dailyLimit <= 0 || over <= 0) return 0
        val days = over / dailyLimit
        return kotlin.math.max(0, kotlin.math.ceil(days - Math.ulp(1.0) * kotlin.math.max(1.0, days) * 4).toInt())
    }
}
