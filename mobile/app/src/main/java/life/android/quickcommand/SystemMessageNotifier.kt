package life.android.quickcommand

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import life.android.MainActivity
import life.android.R

internal class SystemMessageNotifier(private val context: Context) {
    private val manager = context.getSystemService(NotificationManager::class.java)

    init {
        manager?.createNotificationChannel(NotificationChannel(
            CHANNEL_ID, context.getString(R.string.life_inbox_channel), NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = context.getString(R.string.life_inbox_channel_description)
            lockscreenVisibility = NotificationCompat.VISIBILITY_PRIVATE
        })
    }

    fun canPost(): Boolean {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED) return false
        return NotificationManagerCompat.from(context).areNotificationsEnabled() &&
            manager?.getNotificationChannel(CHANNEL_ID)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    @SuppressLint("MissingPermission")
    fun post(message: SystemMessage, session: String) {
        if (!canPost()) return
        val opened = open("life-inbox", message.id)
        val privateVersion = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_life)
            .setContentTitle(context.getString(R.string.life_inbox_channel))
            .setContentText(context.getString(R.string.life_inbox_private_text))
            .setContentIntent(opened)
            .build()
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_life)
            .setContentTitle(message.title)
            .setContentText(message.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(message.body))
            .setContentIntent(opened)
            .setPublicVersion(privateVersion)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAllowSystemGeneratedContextualActions(false)
            .setOnlyAlertOnce(true)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
        message.actions.firstOrNull { it.id == "enable-tracking" }?.let {
            notification.addAction(QuickCommandReceiver.enableTrackingAction(context, session, message.id, it.label))
        }
        message.actions.firstOrNull { it.id == "open-module" && it.module == "spend" }?.let {
            notification.addAction(R.drawable.ic_stat_life, it.label, open("spend", message.id))
        }
        runCatching { NotificationManagerCompat.from(context).notify(tag(message.id), ID, notification.build()) }
    }

    fun cancel(messageId: String) {
        manager?.cancel(tag(messageId), ID)
    }

    fun clear() {
        manager?.activeNotifications?.filter { it.notification.channelId == CHANNEL_ID }
            ?.forEach { manager.cancel(it.tag, it.id) }
    }

    private fun tag(messageId: String) = "life-inbox:$messageId"

    private fun open(tab: String, messageId: String): PendingIntent {
        val target = Uri.Builder().scheme("life-inbox").authority(tab).appendPath(messageId).build()
        val intent = Intent(context, MainActivity::class.java)
            .setAction("life.android.OPEN_ACTIVITY")
            .setData(target)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra("open", tab)
        if (tab == "life-inbox") intent.putExtra("messageId", messageId)
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    companion object {
        const val CHANNEL_ID = "life-system-messages"
        private const val ID = 51
    }
}
