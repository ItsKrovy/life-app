package life.android.quickcommand

import android.app.KeyguardManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import life.android.LifeApp
import life.android.BuildConfig
import life.android.R
import java.time.Instant
import java.time.ZoneId

class QuickCommandReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as? LifeApp ?: return
        if (BuildConfig.SECURITY_V2 && !app.container.secrets.hasSecret()) return
        val target = intent.data ?: return
        if (target.scheme != "life-quick-command") return
        val parts = target.pathSegments
        val keyguard = context.getSystemService(KeyguardManager::class.java) ?: return
        val repository = app.container.quickCommands
        val locked = keyguard.isDeviceLocked
        val showing = keyguard.isKeyguardLocked
        val work: () -> Unit = when {
            intent.action == ACTION_REPLY && target.host == "reply" && parts.size == 1 && idPattern.matches(parts[0]) -> {
                val token = parts[0]
                val allowed = canReceiveReply(locked, showing, app.container.prefs.quickCommandsOnLockScreen)
                val input = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(INPUT)
                val submittedAt = Instant.now()
                val timezone = ZoneId.systemDefault().id
                val dispatch: () -> Unit = {
                    if (allowed) repository.receiveReply(token, input, submittedAt, timezone)
                    else repository.rejectLockedReply(token)
                }
                dispatch
            }
            intent.action == ACTION_ENABLE_TRACKING && target.host == "enable-tracking" && parts.size == 3 &&
                idPattern.matches(parts[2]) && canReceiveReply(locked, showing, allowLocked = false) -> {
                { repository.queueTrackingAction(parts[1], parts[2], parts[0], await = true) }
            }
            else -> return
        }
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try { work() }
            catch (_: Exception) { /* Outbox recovery runs at startup and on reconnect. */ }
            finally { pending.finish() }
        }
    }

    companion object {
        private const val ACTION_REPLY = "life.android.QUICK_COMMAND_REPLY"
        private const val ACTION_ENABLE_TRACKING = "life.android.LIFE_INBOX_ENABLE_TRACKING"
        private const val INPUT = "life.android.quick-command.text"
        private val idPattern = Regex("[0-9a-f]{32}")

        internal fun replyAction(context: Context, token: String): NotificationCompat.Action {
            val target = Uri.Builder().scheme("life-quick-command").authority("reply").appendPath(token).build()
            return NotificationCompat.Action.Builder(
                R.drawable.ic_stat_life,
                context.getString(R.string.quick_command_action),
                pending(context, ACTION_REPLY, target, PendingIntent.FLAG_MUTABLE),
            ).addRemoteInput(RemoteInput.Builder(INPUT)
                .setLabel(context.getString(R.string.quick_command_prompt))
                .setAllowFreeFormInput(true)
                .build())
                .setAllowGeneratedReplies(false)
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
                .setShowsUserInterface(false)
                .setAuthenticationRequired(true)
                .build()
        }

        internal fun enableTrackingAction(
            context: Context,
            session: String,
            messageId: String,
            label: String,
        ): NotificationCompat.Action {
            val target = Uri.Builder().scheme("life-quick-command").authority("enable-tracking")
                .appendPath(session).appendPath(messageId).appendPath(operationId()).build()
            return NotificationCompat.Action.Builder(
                R.drawable.ic_stat_life, label,
                pending(context, ACTION_ENABLE_TRACKING, target, PendingIntent.FLAG_IMMUTABLE),
            ).setShowsUserInterface(false).setAuthenticationRequired(true).build()
        }

        private fun pending(context: Context, action: String, data: Uri, flags: Int): PendingIntent {
            // The explicit component, action, and data are fixed before SystemUI adds RemoteInput.
            val intent = Intent(context, QuickCommandReceiver::class.java).setAction(action)
                .setPackage(context.packageName).setData(data)
            return PendingIntent.getBroadcast(context, 0, intent, flags)
        }
    }
}
