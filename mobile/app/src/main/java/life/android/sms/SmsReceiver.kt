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
import life.android.BuildConfig
import life.android.LifeApp
import life.android.data.smsPayloadOrNull
import life.android.work.PendingSms
import life.android.work.SmsRelayWorker
import java.util.concurrent.TimeUnit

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
                val device = if (BuildConfig.SECURITY_V2) container.prefs.smsEnrollment
                    else container.secrets.mobileCredential()?.sessionId
                val captureId = container.prefs.smsCaptureId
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
                val id = container.smsOutbox.add(PendingSms(server, device, captureId, payload,
                    protectedBank = BuildConfig.SECURITY_V2_ENCRYPTED_ONLY ||
                        (container.prefs.protectBankSms && SmsMatch.looksLikeBank(payload.message))))
                SmsRelayWorker.schedule(container.app, id, immediate = true).result.get(5, TimeUnit.SECONDS)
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
