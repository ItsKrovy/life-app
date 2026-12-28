package life.android.data

import life.android.sms.ReceiptCheck

internal data class InboxStatus(val busy: Boolean = false, val message: String? = null)

/** Report only unresolved banks. HTTP 200 can mean the server ignored a stale or unrelated SMS. */
internal suspend fun recoverReceipts(
    pending: BankSwitchStatus,
    checks: List<ReceiptCheck>,
    send: (SmsPayload) -> SmsSubmitter.Result?,
    reload: suspend () -> BankSwitchStatus?,
): String? {
    val reasons = checks.associate { check ->
        val payload = check.payload(pending)
        val reason = if (payload == null) check.reason else when (val result = send(payload)) {
            null -> "Зөвшөөрөл эсвэл төлөв өөрчлөгдлөө."
            is SmsSubmitter.Result.Accepted -> if (result.skipped == "inactive_bank") {
                "Сервер SMS-ийг бүртгэсэнгүй. Илгээгч, огноо, цаг болон дүнг тулгана уу."
            } else "Серверт бүртгэгдсэн эсэхийг дахин шалгана уу."
            is SmsSubmitter.Result.Rejected -> "Сервер SMS-ийг хүлээн авсангүй (HTTP ${result.code})."
            is SmsSubmitter.Result.Network -> "Сүлжээг шалгаад дахин оролдоно уу."
        }
        check.sender to reason
    }
    val current = if (checks.none { it.row != null }) pending else reload()
        ?: return "Серверээс үр дүнг авч чадсангүй. Төлөвөө шинэчилнэ үү."
    if (current.id != pending.id || current.correction != pending.correction || current.status != "pending")
        return "Шилжилтийн төлөв өөрчлөгдлөө. Төлөвөө шалгана уу."
    return reasons.filterKeys { if (it == "TDB") current.outgoing == null else current.incoming == null }
        .map { (bank, reason) -> "$bank · $reason" }.joinToString("\n").ifEmpty { null }
}
