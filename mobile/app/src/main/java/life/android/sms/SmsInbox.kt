package life.android.sms

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.Telephony
import androidx.core.content.ContextCompat
import life.android.data.SmsPayload
import life.android.data.smsPayloadOrNull

class SmsInbox(private val context: Context) {
    fun hasReadPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) ==
            PackageManager.PERMISSION_GRANTED

    fun latestMatching(sender: String?, allowedSenders: String): SmsPayload? {
        if (!hasReadPermission()) return null
        val rows = readInbox(limit = 40)
        val picked = SmsMatch.pickLatest(rows, sender.orEmpty(), allowedSenders) ?: return null
        return smsPayloadOrNull(picked.address, listOf(picked.body), picked.dateMillis)
    }

    private fun readInbox(limit: Int): List<InboxSms> {
        val out = ArrayList<InboxSms>(limit)
        val resolver = context.applicationContext.contentResolver
        val cursor = resolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            arrayOf(
                Telephony.Sms.ADDRESS,
                Telephony.Sms.BODY,
                Telephony.Sms.DATE,
            ),
            null,
            null,
            "${Telephony.Sms.DATE} DESC",
        ) ?: return out
        cursor.use { rows ->
            val addressIdx = rows.getColumnIndex(Telephony.Sms.ADDRESS)
            val bodyIdx = rows.getColumnIndex(Telephony.Sms.BODY)
            val dateIdx = rows.getColumnIndex(Telephony.Sms.DATE)
            if (addressIdx < 0 || bodyIdx < 0 || dateIdx < 0) return out
            while (rows.moveToNext() && out.size < limit) {
                out.add(
                    InboxSms(
                        address = rows.getString(addressIdx).orEmpty(),
                        body = rows.getString(bodyIdx).orEmpty(),
                        dateMillis = rows.getLong(dateIdx),
                    ),
                )
            }
        }
        return out
    }
}
