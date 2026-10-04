package life.android.korean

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
import life.android.LifeApp
import life.android.MainActivity
import life.android.R
import java.time.Instant
import java.time.ZoneId
import java.util.UUID

class KoreanReminders(private val context: Context, private val cache: KoreanCache) {
    private val alarms = context.getSystemService(AlarmManager::class.java)
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val prefs = context.getSharedPreferences("korean-reminders", Context.MODE_PRIVATE)
    fun deviceId():String = prefs.getString("device",null) ?: UUID.randomUUID().toString().also {prefs.edit().putString("device",it).commit()}
    private fun alarm(section: String, snooze: Boolean = false): PendingIntent = PendingIntent.getBroadcast(context, code(section) + if (snooze) 10 else 0,
        Intent(context, KoreanReminderReceiver::class.java).setAction(if (snooze) SNOOZED else ACTION).putExtra("section", section), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    fun exactAllowed(): Boolean = Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()
    fun enabled(): Boolean {
        channel()
        return NotificationManagerCompat.from(context).areNotificationsEnabled() && manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
    }
    fun status(): String = if(cache.dashboard()?.settings?.reminderDeviceId!=deviceId()) "Save Korean Settings on this phone to select it as your reminder device." else if (!enabled()) "Notifications unavailable. Use in-app or calendar reminders." else if (exactAllowed()) "Scheduled on this device; offline completion may be stale." else "Scheduled on this device with approximate timing. Allow Alarms & reminders for exact delivery."
    private fun channel() { manager.createNotificationChannel(NotificationChannel(CHANNEL, "Korean learning", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "Generic daily lesson and weekly exam reminders" }) }
    private fun schedule(section: String, at: Long, snooze: Boolean = false) {
        try { if (exactAllowed()) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(section, snooze)) else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(section, snooze)) }
        catch (_: SecurityException) { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(section, snooze)) }
    }
    @Synchronized fun reconcile(d: KoreanDashboard? = cache.dashboard(), now: Instant = Instant.now()) {
        if (d == null || !d.settings.reminders || d.settings.reminderDeviceId!=deviceId()) { cancel(); return }
        channel()
        val settingsKey=life.android.data.LifeJson.encodeToString(KoreanSettings.serializer(),d.settings)
        if(prefs.getString("settings",null)!=settingsKey) {
            for(section in listOf("daily","weekly")) {
                alarms.cancel(alarm(section,true))
                prefs.edit().remove("snooze-period:$section").remove("snooze-at:$section").commit()
            }
            prefs.edit().putString("settings",settingsKey).commit()
        }
        val candidates = KoreanReminderPlan.candidates(d, now)
        for (section in listOf("daily", "weekly")) {
            val next = candidates.filter { it.section == section && it.at > now }.minByOrNull { it.at }
            if (next != null) schedule(section, next.at.toEpochMilli()) else alarms.cancel(alarm(section))
            val current = if (section == "daily") d.daily else d.weekly
            if (current?.status in listOf("completed", "locked") || current?.sealedAt != null) { manager.cancel(code(section)); alarms.cancel(alarm(section, true)) }
            else {
                val snoozeAt=prefs.getLong("snooze-at:$section",0)
                if(snoozeAt>now.toEpochMilli()) schedule(section,snoozeAt,true)
                else if(snoozeAt>0) deliverSnoozed(section)
            }
        }
        // Bound durable receipts without deleting any still-pending upload.
        prefs.all.keys.filter { it.startsWith("seen:") && it.removePrefix("seen:").substringAfter(':').substringBefore(':')<now.minusSeconds(60L*86400).toString().take(10) }
            .forEach { prefs.edit().remove(it).commit() }
        candidates.filter { it.at <= now && !KoreanReminderPlan.expired(it, d.settings, now) }.forEach { deliver(it) }
    }
    @Synchronized private fun deliver(r: KoreanReminder, snoozed: Boolean = false) {
        if (!enabled() || prefs.getBoolean("seen:${r.key}" + if (snoozed) ":snooze" else "", false)) return
        val id = code(r.section)
        val open = PendingIntent.getActivity(context, id, Intent(context, MainActivity::class.java).apply { flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP; putExtra("open", "korean"); putExtra("koreanSection", r.section) }, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val snooze = PendingIntent.getBroadcast(context, id + 20, Intent(context, KoreanReminderReceiver::class.java).setAction(SNOOZE).putExtra("section", r.section).putExtra("period", r.periodKey), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val body = "It's time for your Korean ${if (r.section == "daily") "lesson" else "exam"}. Based on your last synced learning settings."
        val notification = NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_stat_life).setContentTitle("A little Korean today")
            .setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body)).setContentIntent(open).setAutoCancel(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).addAction(0, "Snooze 30 min", snooze).build()
        try {
            // Commit receipt before notify: a killed process cannot send the same period again.
            prefs.edit().putBoolean("seen:${r.key}" + if (snoozed) ":snooze" else "", true).putString("receipt:${r.key}" + if (snoozed) ":snooze" else "", "pending").commit()
            manager.notify(id, notification)
        } catch (_: SecurityException) { prefs.edit().remove("seen:${r.key}").remove("receipt:${r.key}").commit() }
    }
    fun snooze(section: String, period: String, now: Instant = Instant.now()) {
        val d = cache.dashboard() ?: return
        if (!d.settings.reminders || d.settings.reminderDeviceId!=deviceId() || section !in listOf("daily", "weekly")) return
        val at = KoreanReminderPlan.quiet(now.plusSeconds(1800).atZone(ZoneId.of(KoreanReminderPlan.effective(d.settings, now).timezone)), d.settings).toInstant()
        val reminder = KoreanReminder(section, at, period)
        if (KoreanReminderPlan.expired(reminder, d.settings, at)) return
        prefs.edit().putString("snooze-period:$section", period).putLong("snooze-at:$section",at.toEpochMilli()).commit()
        schedule(section, at.toEpochMilli(), true); manager.cancel(code(section))
    }
    fun deliverSnoozed(section: String) {
        val d = cache.dashboard() ?: return; if (!d.settings.reminders || d.settings.reminderDeviceId!=deviceId()) return
        val current = if (section == "daily") d.daily else d.weekly
        val period = prefs.getString("snooze-period:$section", null) ?: return
        if (current?.periodKey == period && (current.status in listOf("completed", "locked") || current.sealedAt != null)) return
        val now = Instant.now(); val r = KoreanReminder(section, now, period)
        if (!KoreanReminderPlan.expired(r, d.settings, now)) deliver(r, true)
        prefs.edit().remove("snooze-period:$section").remove("snooze-at:$section").commit()
    }
    suspend fun syncReceipts(send: suspend (KoreanOperation) -> Boolean) {
        val device = deviceId()
        val keys = prefs.all.keys.filter { it.startsWith("receipt:") }
        for (key in keys.take(20)) if (send(KoreanOperation("receipt", deviceId = device, reminderKey = key.removePrefix("receipt:")))) prefs.edit().remove(key).commit()
    }
    @Synchronized fun cancel() { for (section in listOf("daily", "weekly")) { alarms.cancel(alarm(section)); alarms.cancel(alarm(section, true)); manager.cancel(code(section)) } }
    fun clear() { cancel(); prefs.edit().clear().commit() }
    companion object { const val ACTION = "life.android.KOREAN_REMINDER"; const val SNOOZE = "life.android.KOREAN_SNOOZE"; const val SNOOZED = "life.android.KOREAN_SNOOZED"; private const val CHANNEL = "korean-learning"; private fun code(section: String) = if (section == "weekly") 182 else 181 }
}
class KoreanReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val app = context.applicationContext as? LifeApp ?: return
        if (!app.container.secrets.hasSecret()) { app.container.koreanReminders.cancel(); return }
        val section = intent?.getStringExtra("section") ?: "daily"
        when (intent?.action) {
            KoreanReminders.SNOOZE -> app.container.koreanReminders.snooze(section, intent.getStringExtra("period") ?: return)
            KoreanReminders.SNOOZED -> app.container.koreanReminders.deliverSnoozed(section)
            KoreanReminders.ACTION -> app.container.koreanReminders.reconcile()
        }
    }
}
