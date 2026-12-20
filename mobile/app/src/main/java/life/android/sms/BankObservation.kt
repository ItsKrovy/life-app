package life.android.sms

import kotlinx.serialization.Serializable
import life.android.data.SmsPayload
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate

// Only the authenticated envelope may leave the protected pilot outbox.
// Keep the original text inside it for the existing client-side ledger rules.
@Serializable
internal class BankObservation(
    val message: String, val timestamp: String, val date: String, val credited: Boolean,
    val amountMinor: Long, val balanceMinor: Long,
) {
    companion object {
        private const val MONEY = """((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})"""
        private val tdb = Regex("""^TDB:\s*Tanii\s+\d+\s+(dansand|dansnaas)\s+(-?)$MONEY\s+MNT\s+(orlogo|zarlaga)\s+hiigdej\s+bolomjit\s+uldegdel\s+$MONEY\s+bolloo\.\s*(\d{2})\.(\d{2})\.(\d{2})\.?$""", RegexOption.IGNORE_CASE)
        private val golomt = Regex("""has been (debited|credited) with\s+$MONEY.*?Date:\s*(\d{4}-\d{2}-\d{2}).*?Remarks:\s*(.+?)\s*Balance:\s*$MONEY(?!\d)""",
            setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

        private fun minor(raw: String) = BigDecimal(raw.replace(",", "")).movePointRight(2).longValueExact()
            .also { require(it in 0..9_007_199_254_740_991L) }

        fun parse(input: SmsPayload): BankObservation? {
            val text = input.message.trim()
            if (text.length !in 1..4096) return null
            return runCatching {
                Instant.parse(input.timestamp)
                val isTdb = text.startsWith("TDB:", true)
                val fields = (if (isTdb) tdb.matchEntire(text) else golomt.find(text))?.groupValues ?: return null
                val credit = if (isTdb) fields[1].equals("dansand", true) else fields[1].equals("credited", true)
                if (isTdb) require(fields[2] == (if (credit) "" else "-") &&
                    fields[4].equals(if (credit) "orlogo" else "zarlaga", true))
                val date = if (isTdb) "20${fields[8]}-${fields[6]}-${fields[7]}" else fields[3]
                require(LocalDate.parse(date).year > 0)
                val amount = minor(fields[if (isTdb) 3 else 2])
                require(amount > 0)
                BankObservation(text, input.timestamp, date, credit, amount, minor(fields[5]))
            }.getOrNull()
        }
    }
}
