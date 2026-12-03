package life.android.sms

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Telephony
import android.util.Log
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import life.android.LifeApp
import life.android.data.smsPayloadOrNull
import life.android.work.SmsRelayWorker

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val container = (context.applicationContext as? LifeApp)?.container ?: return

        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECEIVE_SMS,
            ) != PackageManager.PERMISSION_GRANTED
        ) return
        val pending = goAsync()
        scope.launch {
            try {
                if (!container.prefs.smsSubmitEnabled) return@launch
                val session = container.secrets.mobileCredential()?.sessionId ?: return@launch
                val server = container.prefs.baseUrl
                val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return@launch
                if (messages.isEmpty()) return@launch
                val sender = messages.first().originatingAddress
                if (!SmsSenderFilter.isAllowed(sender, container.prefs.smsAllowedSenders)) return@launch
                val payload = smsPayloadOrNull(
                    sender = sender,
                    parts = messages.map { it.messageBody },
                    timestampMillis = messages.first().timestampMillis,
                ) ?: return@launch
                if (!SmsMatch.isRelayMessage(payload.message)) return@launch
                SmsRelayWorker.enqueue(
                    context = context.applicationContext,
                    baseUrl = server,
                    session = session,
                    payload = payload,
                )
            } catch (_: Exception) {
                Log.e("SmsReceiver", "Could not queue SMS relay")
            } finally {
                pending.finish()
            }
        }
    }

    private companion object {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    }
}
