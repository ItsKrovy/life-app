package life.android.sms

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.Telephony
import androidx.core.content.ContextCompat
import life.android.data.BankSwitchStatus
import life.android.data.SmsPayload
import life.android.data.smsPayloadOrNull

class SmsInbox(private val context: Context) {
    fun hasReadPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) ==
            PackageManager.PERMISSION_GRANTED

    fun latestMatching(sender: String?, allowedSenders: String): SmsPayload? {
        if (!hasReadPermission()) return null
        val picked = SmsMatch.pickLatest(readInbox(allowedSenders, null), sender.orEmpty(), allowedSenders) ?: return null
        return smsPayloadOrNull(picked.address, listOf(picked.body), picked.originalTime)
    }

    internal fun switchReceipts(state: BankSwitchStatus, allowedSenders: String): List<ReceiptCheck> {
        val window = requireNotNull(SmsMatch.receiptWindow(state))
        check(hasReadPermission())
        val approved = listOfNotNull("TDB".takeIf { state.outgoing == null }, state.sender.takeIf { state.incoming == null })
            .filter { SmsSenderFilter.isAllowed(it, allowedSenders) }
        val rows = if (approved.isEmpty()) emptyList() else readInbox(approved.joinToString(","), window)
        return SmsMatch.scanReceipts(rows, state, allowedSenders)
    }

    private fun readInbox(allowedSenders: String, window: LongRange?): List<InboxSms> {
        val out = ArrayList<InboxSms>()
        val resolver = context.applicationContext.contentResolver
        // A delayed recovery may be beyond the ordinary 40-message page.
        // Use the server-approved window, including delayed deliveries and epoch seconds.
        val selection = window?.let {
            "(${Telephony.Sms.DATE_SENT} >= ? AND ${Telephony.Sms.DATE_SENT} <= ?) OR " +
                "(${Telephony.Sms.DATE} >= ? AND ${Telephony.Sms.DATE} <= ?) OR " +
                "(${Telephony.Sms.DATE_SENT} >= ? AND ${Telephony.Sms.DATE_SENT} <= ?)"
        }
        val args = window?.let { arrayOf(it.first.toString(), it.last.toString(), it.first.toString(), it.last.toString(),
            (it.first / 1000).toString(), (it.last / 1000).toString()) }
        fun query(where: String?, params: Array<String>?) = resolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            arrayOf(
                Telephony.Sms.ADDRESS,
                Telephony.Sms.BODY,
                Telephony.Sms.DATE,
                Telephony.Sms.DATE_SENT,
            ),
            where,
            params,
            "${Telephony.Sms.DATE} DESC",
        )
        val cursor = try {
            query(selection, args)
        } catch (error: IllegalArgumentException) {
            // Some inbox providers restrict compound selections. Keep the
            // query bounded and still check DATE_SENT on every returned row.
            if (window == null) throw error
            query("${Telephony.Sms.DATE} >= ? AND ${Telephony.Sms.DATE} <= ?",
                arrayOf(window.first.toString(), window.last.toString()))
        } ?: error("SMS inbox unavailable")
        cursor.use { rows ->
            val addressIdx = rows.getColumnIndex(Telephony.Sms.ADDRESS)
            val bodyIdx = rows.getColumnIndex(Telephony.Sms.BODY)
            val dateIdx = rows.getColumnIndex(Telephony.Sms.DATE)
            val sentIdx = rows.getColumnIndex(Telephony.Sms.DATE_SENT)
            check(addressIdx >= 0 && bodyIdx >= 0 && dateIdx >= 0)
            repeat(if (window == null) 40 else rows.count) {
                if (!rows.moveToNext()) return out
                val address = rows.getString(addressIdx).orEmpty()
                if (!SmsSenderFilter.isAllowed(address, allowedSenders)) return@repeat
                out.add(
                    InboxSms(
                        address = address,
                        body = rows.getString(bodyIdx).orEmpty(),
                        dateMillis = rows.getLong(dateIdx),
                        sentMillis = if (sentIdx >= 0) rows.getLong(sentIdx) else 0,
                    ),
                )
            }
        }
        return out
    }
}
