package life.android.sms

import life.android.data.BankSwitchStatus
import life.android.data.smsPayloadOrNull
import java.time.Instant

data class InboxSms(
    val address: String,
    val body: String,
    val dateMillis: Long,
    val sentMillis: Long = 0,
) {
    // Some providers store DATE_SENT in epoch seconds instead of milliseconds.
    val originalTime: Long get() = when {
        sentMillis <= 0 -> dateMillis
        sentMillis in 1_000_000_000L..9_999_999_999L && dateMillis >= 1_000_000_000_000L -> sentMillis * 1000
        else -> sentMillis
    }
}

internal class ReceiptCheck(val sender: String, val row: InboxSms?, val reason: String) {
    fun payload(state: BankSwitchStatus) = row?.let {
        smsPayloadOrNull(it.address, listOf(it.body), it.originalTime)?.copy(
            bankSwitchId = state.id, bankSwitchCorrectionId = state.correction?.id,
        )
    }
}

object SmsMatch {
    private val tdbReceipt = Regex(
        """^TDB:\s*Tanii\s+\d+\s+(?:dansand\s+[\d,.]+\s+MNT\s+orlogo|dansnaas\s+-[\d,.]+\s+MNT\s+zarlaga)\s+hiigdej\s+bolomjit\s+uldegdel\s+[\d,.]+\s+bolloo\.\s*\d{2}\.\d{2}\.\d{2}\.?$""",
        RegexOption.IGNORE_CASE,
    )
    private val electricityReceipt = Regex(
        """^KOD:\s*\d{1,20}\s*,\s*(?:tulburiin\s+uldegdelgui\s+baina|uldegdel:\s*[\d,.]+\s*MNT\s+baina)\s*\.""",
        RegexOption.IGNORE_CASE,
    )

    fun isRelayMessage(body: String): Boolean = looksLikeBank(body) || electricityReceipt.containsMatchIn(body.trim())

    fun looksLikeBank(body: String): Boolean {
        val text = body.trim()
        if (text.isEmpty()) return false
        return text.contains("has been debited", ignoreCase = true) ||
            text.contains("has been credited", ignoreCase = true) ||
            tdbReceipt.matches(text)
    }

    fun senderMatches(address: String, filter: String): Boolean {
        val needle = filter.trim()
        if (needle.isEmpty()) return true
        val hay = address.trim()
        if (hay.contains(needle, ignoreCase = true)) return true
        val compactHay = hay.filter { it.isLetterOrDigit() }.lowercase()
        val compactNeedle = needle.filter { it.isLetterOrDigit() }.lowercase()
        return compactNeedle.isNotEmpty() && compactHay.contains(compactNeedle)
    }

    private val outgoingAmount = Regex("""dansnaas\s+-([\d,.]+)\s+MNT""", RegexOption.IGNORE_CASE)
    private val outgoingBalance = Regex("""uldegdel\s+([\d,.]+)\s+bolloo""", RegexOption.IGNORE_CASE)
    private val incomingAmount = Regex("""has been credited with\s+([\d,]+\.\d{2})(?!\d)""", RegexOption.IGNORE_CASE)

    fun receiptWindow(state: BankSwitchStatus): LongRange? {
        if (state.status != "pending" || state.id.isBlank() || state.transfer <= 0 ||
            !SmsSenderFilter.isAllowed(state.sender, SmsSenderFilter.DEFAULT_SENDERS)) return null
        val start = runCatching { Instant.parse(state.startedAt).toEpochMilli() }.getOrNull() ?: return null
        val end = runCatching { Instant.parse(state.expiresAt).toEpochMilli() }.getOrNull() ?: return null
        if (end - start !in 1L..86_400_000L) return null
        return start..end
    }

    /** At most one original SMS per missing bank. An invalid switch never falls back to an ordinary refresh. */
    internal fun scanReceipts(rows: List<InboxSms>, state: BankSwitchStatus, allowedSenders: String): List<ReceiptCheck> {
        val window = receiptWindow(state) ?: return emptyList()
        val correction = state.correction
        val transfer = correction?.transfer ?: state.transfer
        val missing = buildList {
            if (state.outgoing == null) add("TDB")
            if (state.incoming == null) add(state.sender)
        }
        return missing.map { sender ->
            if (!SmsSenderFilter.isAllowed(sender, allowedSenders))
                return@map ReceiptCheck(sender, null, "Илгээгчийг зөвшөөрөөгүй байна.")
            val candidates = rows.filter { SmsSenderFilter.isAllowed(it.address, sender) }
            val timed = candidates.filter { it.originalTime in window }
            val matched = timed.firstOrNull { row ->
                fun amount(pattern: Regex) = pattern.find(row.body)?.groupValues?.get(1)?.replace(",", "")?.toDoubleOrNull()
                if (sender != "TDB") amount(incomingAmount) == transfer
                else tdbReceipt.matches(row.body.trim()) && (if (correction != null)
                    amount(outgoingAmount) == transfer && amount(outgoingBalance) == correction.tdbHeld
                else amount(outgoingAmount).let { it == transfer || it == state.tdb })
            }
            val reason = when {
                matched != null -> ""
                candidates.isEmpty() -> "Энэ хугацаанд SMS олдсонгүй. Илгээгчийн дугаар, эхний SMS-ийн цагийг шалгана уу."
                timed.isEmpty() -> "SMS илгээсэн цаг сонгосон хугацаанд багтахгүй байна."
                sender == "TDB" -> "Шилжүүлсэн дүн, түгжсэн үлдэгдэл эсвэл SMS-ийн загвар таарахгүй байна."
                else -> "Орлогын дүн эсвэл SMS-ийн загвар таарахгүй байна."
            }
            ReceiptCheck(sender, matched, reason)
        }
    }

    /**
     * `rows` must already be newest-first. Prefer a bank SMS from the configured
     * sender. Never fall back to TDB for a Golomt balance refresh.
     * Every candidate must pass this phone's upload allowlist first.
     */
    fun pickLatest(rows: List<InboxSms>, sender: String, allowedSenders: String): InboxSms? {
        val allowedRows = rows.filter { SmsSenderFilter.isAllowed(it.address, allowedSenders) }
        if (allowedRows.isEmpty()) return null
        val filter = sender.trim()
        val bank = allowedRows.filter { looksLikeBank(it.body) }
        if (SmsSenderFilter.isAllowed(filter, "TDB"))
            return bank.firstOrNull { SmsSenderFilter.isAllowed(it.address, "TDB") && tdbReceipt.matches(it.body.trim()) }
        val golomt = bank.filter { SmsSenderFilter.isAllowed(it.address, SmsSenderFilter.DEFAULT_SENDERS) &&
            !tdbReceipt.matches(it.body.trim()) }
        if (SmsSenderFilter.isAllowed(filter, SmsSenderFilter.DEFAULT_SENDERS)) {
            return golomt.firstOrNull { SmsSenderFilter.isAllowed(it.address, filter) }
        }
        if (filter.isEmpty() && golomt.isNotEmpty()) return golomt.first()
        if (filter.isNotEmpty()) {
            bank.firstOrNull { senderMatches(it.address, filter) }?.let { return it }
        }
        return bank.firstOrNull()
    }
}
