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

    fun latestMatching(sender: String?, allowedSenders: String, bankSwitch: BankSwitchStatus? = null): SmsPayload? {
        if (!hasReadPermission()) return null
        val pending = bankSwitch?.takeIf { it.status == "pending" }
        val window = pending?.let { SmsMatch.receiptWindow(it) ?: return null }
        val rows = readInbox(allowedSenders, window)
        val picked = (if (pending != null) SmsMatch.missingReceipt(rows, pending, allowedSenders)
            else SmsMatch.pickLatest(rows, sender.orEmpty(), allowedSenders)) ?: return null
        // DATE_SENT is the service-center timestamp used by SmsReceiver.
        val timestamp = picked.sentMillis.takeIf { it > 0 } ?: picked.dateMillis
        return smsPayloadOrNull(picked.address, listOf(picked.body), timestamp)?.copy(bankSwitchId = pending?.id)
    }

    private fun readInbox(allowedSenders: String, window: LongRange?): List<InboxSms> {
        val out = ArrayList<InboxSms>()
        val resolver = context.applicationContext.contentResolver
        // A delayed recovery may be beyond the ordinary 40-message page.
        // Restrict that query to the original transfer window, including DATE_SENT.
        val selection = window?.let {
            "(${Telephony.Sms.DATE_SENT} BETWEEN ? AND ?) OR (${Telephony.Sms.DATE} BETWEEN ? AND ?)"
        }
        val args = window?.let { arrayOf(it.first.toString(), it.last.toString(), it.first.toString(), it.last.toString()) }
        val cursor = resolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            arrayOf(
                Telephony.Sms.ADDRESS,
                Telephony.Sms.BODY,
                Telephony.Sms.DATE,
                Telephony.Sms.DATE_SENT,
            ),
            selection,
            args,
            "${Telephony.Sms.DATE} DESC",
        ) ?: return out
        cursor.use { rows ->
            val addressIdx = rows.getColumnIndex(Telephony.Sms.ADDRESS)
            val bodyIdx = rows.getColumnIndex(Telephony.Sms.BODY)
            val dateIdx = rows.getColumnIndex(Telephony.Sms.DATE)
            val sentIdx = rows.getColumnIndex(Telephony.Sms.DATE_SENT)
            if (addressIdx < 0 || bodyIdx < 0 || dateIdx < 0) return out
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
