package life.android.sms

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

    fun electricityReply(text: String): String? {
        val prefix = electricityReceipt.find(text.trim())?.value ?: return null
        val amount = Regex("""uldegdel:\s*([\d,.]+)""", RegexOption.IGNORE_CASE).find(prefix)?.groupValues?.get(1)
        if (amount != null) {
            if (!amount.matches(Regex("""(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?"""))) return null
            val minor = amount.replace(",", "").toBigDecimal().movePointRight(2)
            if (minor > 9_007_199_254_740_991L.toBigDecimal()) return null
        }
        return prefix
    }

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

    /**
     * `rows` must already be newest-first. Prefer a bank SMS from the configured
     * sender; otherwise any supported bank SMS.
     * Every candidate must pass this phone's upload allowlist first.
     */
    fun pickLatest(rows: List<InboxSms>, sender: String, allowedSenders: String): InboxSms? {
        val allowedRows = rows.filter { SmsSenderFilter.isAllowed(it.address, allowedSenders) }
        if (allowedRows.isEmpty()) return null
        val filter = sender.trim()
        val bank = allowedRows.filter { looksLikeBank(it.body) }
        if (filter.isNotEmpty()) {
            bank.firstOrNull { senderMatches(it.address, filter) }?.let { return it }
        }
        return bank.firstOrNull()
    }
}
