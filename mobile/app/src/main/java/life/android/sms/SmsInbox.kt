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
        val rows = readInbox(limit = 40, allowedSenders = allowedSenders)
        val pending = bankSwitch?.takeIf { it.status == "pending" }
        val picked = (if (pending != null) SmsMatch.missingReceipt(rows, pending, allowedSenders)
            else SmsMatch.pickLatest(rows, sender.orEmpty(), allowedSenders)) ?: return null
        // DATE_SENT is the service-center timestamp used by SmsReceiver.
        val timestamp = picked.sentMillis.takeIf { it > 0 } ?: picked.dateMillis
        return smsPayloadOrNull(picked.address, listOf(picked.body), timestamp)?.copy(bankSwitchId = pending?.id)
    }

    private fun readInbox(limit: Int, allowedSenders: String): List<InboxSms> {
        val out = ArrayList<InboxSms>(limit)
        val resolver = context.applicationContext.contentResolver
        val cursor = resolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            arrayOf(
                Telephony.Sms.ADDRESS,
                Telephony.Sms.BODY,
                Telephony.Sms.DATE,
                Telephony.Sms.DATE_SENT,
            ),
            null,
            null,
            "${Telephony.Sms.DATE} DESC",
        ) ?: return out
        cursor.use { rows ->
            val addressIdx = rows.getColumnIndex(Telephony.Sms.ADDRESS)
            val bodyIdx = rows.getColumnIndex(Telephony.Sms.BODY)
            val dateIdx = rows.getColumnIndex(Telephony.Sms.DATE)
            val sentIdx = rows.getColumnIndex(Telephony.Sms.DATE_SENT)
            if (addressIdx < 0 || bodyIdx < 0 || dateIdx < 0) return out
            repeat(limit) {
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
