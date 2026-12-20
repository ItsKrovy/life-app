package life.android.sms

import kotlinx.serialization.Serializable
import life.android.data.SmsPayload
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate

// Only the authenticated envelope may leave the protected outbox.
// Keep the original text inside it for the existing client-side ledger rules.
@Serializable
internal class BankObservation(
    val message: String, val timestamp: String, val date: String, val credited: Boolean,
    val amountMinor: Long, val balanceMinor: Long, val viaBalanceRefresh: Boolean = false,
) {
    companion object {
        private const val MONEY = """((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})"""
        private val tdb = Regex("""^TDB:\s*Tanii\s+\d+\s+(dansand|dansnaas)\s+(-?)$MONEY\s+MNT\s+(orlogo|zarlaga)\s+hiigdej\s+bolomjit\s+uldegdel\s+$MONEY\s+bolloo\.\s*(\d{2})\.(\d{2})\.(\d{2})\.?$""", RegexOption.IGNORE_CASE)
        private val golomt = Regex("""has been (debited|credited) with\s+$MONEY.*?Date:\s*(\d{4}-\d{2}-\d{2}).*?Remarks:\s*(.+?)\s*Balance:\s*$MONEY(?!\d)""",
            setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

        private fun minor(raw: String) = BigDecimal(raw.replace(",", "")).movePointRight(2).longValueExact()
            .also { require(it in 0..9_007_199_254_740_991L) }

        fun parse(input: SmsPayload, viaBalanceRefresh: Boolean = false): BankObservation? {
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
                BankObservation(text, input.timestamp, date, credit, amount, minor(fields[5]), viaBalanceRefresh)
            }.getOrNull()
        }
    }
}

@Serializable
private class UtilityObservation(val kind: String, val sender: String, val message: String, val timestamp: String)

// Only an original utility reply from the designated number may take this
// path. Keep the payment instructions and unrelated account numbers off wire.
internal fun protectedObservation(input: SmsPayload, utilities: Boolean, viaBalanceRefresh: Boolean = false): ByteArray? {
    val text = input.message.trim()
    if (!text.startsWith("KOD:", ignoreCase = true)) {
        if (input.sender.trim() == "137004") return null
        val bank = BankObservation.parse(input, viaBalanceRefresh) ?: return null
        return kotlinx.serialization.json.Json.encodeToString(bank).encodeToByteArray()
    }
    if (viaBalanceRefresh || !utilities || input.sender.trim() != "137004" || input.number.trim() != "137004" ||
        text.length > 4096 || runCatching { Instant.parse(input.timestamp).toEpochMilli() }.getOrDefault(0) <= 0) return null
    val prefix = SmsMatch.electricityReply(text) ?: return null
    val observation = UtilityObservation("electricity", "137004", prefix, input.timestamp)
    return kotlinx.serialization.json.Json.encodeToString(observation).encodeToByteArray()
}
