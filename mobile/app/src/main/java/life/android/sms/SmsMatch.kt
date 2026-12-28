package life.android.sms

import life.android.data.BankSwitchStatus
import java.time.Instant

data class InboxSms(
    val address: String,
    val body: String,
    val dateMillis: Long,
    val sentMillis: Long = 0,
)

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

    /** Recover one missing leg on explicit refresh. The server verifies the
     * switch ID, direction, balance, date and exact amount under the Spend lock. */
    fun missingReceipt(rows: List<InboxSms>, state: BankSwitchStatus, allowedSenders: String): InboxSms? {
        val window = receiptWindow(state) ?: return null
        val correction = state.correction
        val transfer = correction?.transfer ?: state.transfer
        return rows.firstOrNull { row ->
            val time = row.sentMillis.takeIf { it > 0 } ?: row.dateMillis
            if (time !in window || !SmsSenderFilter.isAllowed(row.address, allowedSenders)) return@firstOrNull false
            fun amount(pattern: Regex) = pattern.find(row.body)?.groupValues?.get(1)?.replace(",", "")?.toDoubleOrNull()
            when {
                state.incoming == null && SmsSenderFilter.isAllowed(row.address, state.sender) ->
                    amount(incomingAmount) == transfer
                state.outgoing == null && SmsSenderFilter.isAllowed(row.address, "TDB") && tdbReceipt.matches(row.body.trim()) ->
                    if (correction != null) amount(outgoingAmount) == transfer &&
                        amount(outgoingBalance) == correction.tdbHeld
                    else amount(outgoingAmount).let { it == transfer || it == state.tdb }
                else -> false
            }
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
