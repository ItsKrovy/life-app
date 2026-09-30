package life.android.sms

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Telephony
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import life.android.LifeApp
import life.android.data.smsPayloadOrNull

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val container = (context.applicationContext as? LifeApp)?.container ?: return

        if (ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECEIVE_SMS,
            ) != PackageManager.PERMISSION_GRANTED
        ) return
        if (!container.prefs.smsSubmitEnabled) return
        val smsSecret = container.secrets.getSmsSecret() ?: return
        if (!container.secrets.hasSecret()) return

        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        if (messages.isEmpty()) return
        val payload = smsPayloadOrNull(
            sender = messages.first().originatingAddress,
            parts = messages.map { it.messageBody },
            timestampMillis = messages.first().timestampMillis,
        ) ?: return

        val pending = goAsync()
        scope.launch {
            try {
                container.smsSubmitter.submit(
                    baseUrl = container.prefs.baseUrl,
                    smsSecret = smsSecret,
                    payload = payload,
                )
            } finally {
                pending.finish()
            }
        }
    }

    private companion object {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    }
}