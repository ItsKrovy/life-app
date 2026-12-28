package life.android.sms

/** Device-local consent for SMS uploads, independent of the web's balance preference. */
object SmsSenderFilter {
    const val DEFAULT_SENDERS = "132525, GolomtBank"

    // An upgrade must not silently extend an existing phone's upload consent.
    fun initialSenders(existingSetup: Boolean) = if (existingSetup) "TDB" else DEFAULT_SENDERS

    fun hasSenders(allowedSenders: String) = allowedSenders.any { it.isLetterOrDigit() }

    fun isAllowed(address: String?, allowedSenders: String): Boolean {
        val sender = normalize(address.orEmpty())
        if (sender.isEmpty()) return false
        return allowedSenders.split(',', ';', '\n', '\r').any {
            val allowed = normalize(it)
            allowed.isNotEmpty() && sender == allowed
        }
    }

    // Ignore display formatting, but never use substring or suffix matching:
    // allowing 132525 must not also allow 99132525 or GolomtBankPromo.
    private fun normalize(sender: String): String =
        sender.filter { it.isLetterOrDigit() }.lowercase()
}
