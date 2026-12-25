package life.android.data

import java.math.RoundingMode
import java.text.NumberFormat
import java.util.Locale

private val ZERO_DECIMAL = setOf("MNT", "JPY", "KRW", "VND", "IDR", "HUF", "CLP")

object Money {
    fun formatDailyPlan(plan: Double, currency: String): String =
        format(if (currency.equals("MNT", ignoreCase = true)) kotlin.math.floor(plan) else plan, currency)

    fun format(amount: Double, currency: String = "MNT", precise: Boolean = false): String {
        val code = currency.uppercase(Locale.US)
        val zero = code in ZERO_DECIMAL && !precise
        val nf = NumberFormat.getNumberInstance(Locale.US).apply {
            roundingMode = RoundingMode.HALF_UP
            if (zero) {
                maximumFractionDigits = 0
                minimumFractionDigits = 0
            } else {
                maximumFractionDigits = 2
                minimumFractionDigits = if (precise) 0 else 2
            }
        }
        val body = nf.format(amount)
        return if (code == "MNT") "₮$body" else "$body $code"
    }

    fun body(amount: Double, currency: String = "MNT"): String {
        val code = currency.uppercase(Locale.US)
        val zero = code in ZERO_DECIMAL
        val nf = NumberFormat.getNumberInstance(Locale.US).apply {
            roundingMode = RoundingMode.HALF_UP
            if (zero) {
                maximumFractionDigits = 0
                minimumFractionDigits = 0
            } else {
                maximumFractionDigits = 2
                minimumFractionDigits = 2
            }
        }
        return nf.format(amount)
    }

    fun compact(amount: Double): String {
        val sign = if (amount < 0) "-" else ""
        val abs = kotlin.math.abs(amount)
        val nf = NumberFormat.getNumberInstance(Locale.US).apply {
            roundingMode = RoundingMode.HALF_UP
            maximumFractionDigits = 1
            minimumFractionDigits = 0
        }
        return when {
            abs >= 1_000_000 -> sign + trimShort(nf.format(abs / 1_000_000.0)) + "m"
            abs >= 1_000 -> sign + trimShort(nf.format(abs / 1_000.0)) + "k"
            else -> {
                val whole = NumberFormat.getNumberInstance(Locale.US).apply {
                    roundingMode = RoundingMode.HALF_UP
                    maximumFractionDigits = 0
                    minimumFractionDigits = 0
                }
                sign + whole.format(abs)
            }
        }
    }

    fun percent(value: Double, digits: Int = 0): String {
        val nf = NumberFormat.getNumberInstance(Locale.US).apply {
            roundingMode = RoundingMode.HALF_UP
            maximumFractionDigits = digits
            minimumFractionDigits = digits
        }
        val sign = if (value > 0) "+" else ""
        return "$sign${nf.format(value)}%"
    }

    fun rate(value: Double, digits: Int = 2): String {
        val nf = NumberFormat.getNumberInstance(Locale.US).apply {
            roundingMode = RoundingMode.HALF_UP
            maximumFractionDigits = digits
            minimumFractionDigits = digits
        }
        return "${nf.format(value)}%"
    }

    private fun trimShort(formatted: String): String =
        formatted.replace(Regex("\\.0$"), "")
}

fun pluralDays(n: Int): String = "$n хоног"
