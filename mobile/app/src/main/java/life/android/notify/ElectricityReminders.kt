package life.android.notify

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.net.toUri
import life.android.LifeApp
import life.android.R
import life.android.data.ElectricityMeter
import life.android.data.ElectricityReminderPlan
import life.android.data.PrefsStore
import java.time.Instant

class ElectricityReminders(private val context: Context, private val prefs: PrefsStore) {
    private val alarms = context.getSystemService(AlarmManager::class.java)
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val delivery = context.getSharedPreferences(CHANNEL, Context.MODE_PRIVATE)

    private fun alarmIntent() = PendingIntent.getBroadcast(
        context, ID, Intent(context, ElectricityReminderReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    @Synchronized
    fun reconcile(meter: ElectricityMeter?, now: Instant = Instant.now()) {
        if (meter?.startedOn == null || meter.latestReading == null) {
            cancel()
            return
        }
        val next = ElectricityReminderPlan.nextAlarm(now).toEpochMilli()
        val operation = alarmIntent()
        try {
            if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
            } else {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
            }
        } catch (_: SecurityException) {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
        }

        val due = ElectricityReminderPlan.outstanding(meter, now)
        if (due == null) {
            manager.cancel(ID)
            return
        }
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Цахилгааны заалтын сануулга", NotificationManager.IMPORTANCE_HIGH))
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled() ||
            manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) return
        val key = "${prefs.baseUrl}|$due"
        if (delivery.getString("cycle", null) == key) return
        val open = PendingIntent.getActivity(context, ID, Intent(Intent.ACTION_VIEW,
            (prefs.baseUrl.trimEnd('/') + "/electricity#electricity-reading").toUri()),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_life)
            .setContentTitle("Цахилгааны заалт оруулах цаг боллоо")
            .setContentText("$due-ны мөчлөгийг хаахын тулд тоолуурын нийт заалтыг оруулна уу.")
            .setContentIntent(open)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .build()
        try {
            manager.notify(ID, notification)
            delivery.edit().putString("cycle", key).apply()
        } catch (_: SecurityException) { /* Retry when notification permission is restored. */ }
    }

    @Synchronized
    fun cancel() {
        alarms.cancel(alarmIntent())
        manager.cancel(ID)
    }

    private companion object {
        const val CHANNEL = "electricity-meter-reminders"
        const val ID = 92
    }
}

class ElectricityReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val app = context.applicationContext as? LifeApp ?: return
        val container = app.container
        if (container.secrets.hasSecret()) container.electricityReminders.reconcile(container.cache.load()?.electricity)
        else container.electricityReminders.cancel()
    }
}
