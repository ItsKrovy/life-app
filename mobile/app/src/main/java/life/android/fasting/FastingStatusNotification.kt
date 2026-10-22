package life.android.fasting

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import life.android.MainActivity
import life.android.R

/** Android owns the stopwatch ticks; no service, alarms or network loop are needed. */
class FastingStatusNotification(private val context: Context) {
    fun cancel() {
        NotificationManagerCompat.from(context).cancel(ID)
    }

    fun update(snapshot: FastingSnapshot?, now: Long = System.currentTimeMillis()) {
        val timer = fastingStatusTimer(snapshot?.active, now)
        if (timer == null) {
            cancel()
            return
        }
        if (
            Build.VERSION.SDK_INT >= 33 &&
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                    PackageManager.PERMISSION_GRANTED
        ) return

        context.getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(
                CHANNEL,
                context.getString(R.string.channel_fasting_timer),
                NotificationManager.IMPORTANCE_LOW,
            )
        )
        val open = PendingIntent.getActivity(
            context,
            ID,
            Intent(context, MainActivity::class.java).apply {
                action = "life.android.OPEN_FASTING"
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("open", "fasting")
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val hidden = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_fasting)
            .setContentTitle(context.getString(R.string.app_name))
            .setContentText(context.getString(R.string.fasting_timer_private))
            .setContentIntent(open)
            .setShowWhen(false)
            .setOngoing(true)
            .setSilent(true)
            .build()
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_fasting)
            .setContentTitle(context.getString(R.string.fasting_timer_title))
            .setContentText(context.getString(R.string.fasting_timer_plan, timer.plannedLabel))
            .setContentIntent(open)
            .setWhen(System.currentTimeMillis() - timer.elapsedMillis)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setChronometerCountDown(false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(
                if (snapshot?.settings?.lockScreenDetails == true) NotificationCompat.VISIBILITY_PUBLIC
                else NotificationCompat.VISIBILITY_PRIVATE
            )
            .setPublicVersion(hidden)
            .build()
        runCatching { NotificationManagerCompat.from(context).notify(ID, notification) }
    }

    private companion object {
        const val CHANNEL = "fasting-timer"
        const val ID = 8106
    }
}
