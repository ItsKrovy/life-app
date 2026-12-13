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
import life.android.LifeApp
import life.android.MainActivity
import life.android.R
import life.android.data.BillCopy
import life.android.data.BillReminderPlan
import life.android.data.MobileSnapshot
import life.android.data.Money
import life.android.data.PrefsStore
import life.android.data.ScheduledBill
import java.time.ZonedDateTime

/** One daily wake-up handles every bill, so bills sharing a date never overwrite each other. */
class BillReminders(private val context: Context, private val prefs: PrefsStore) {
    private val alarms = context.getSystemService(AlarmManager::class.java)
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val delivered = context.getSharedPreferences("bill-reminders", Context.MODE_PRIVATE)

    fun exactAllowed(): Boolean = Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()

    private fun pending(): PendingIntent = PendingIntent.getBroadcast(
        context, 80, Intent(context, BillReminderReceiver::class.java).setAction(ACTION),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    @Synchronized
    fun reconcile(snapshot: MobileSnapshot?, now: ZonedDateTime = ZonedDateTime.now()) {
        val bills = snapshot?.bills
        val schedules = bills?.items.orEmpty() + bills?.hourlyForecasts.orEmpty()
        if (!prefs.billRemindersEnabled || snapshot == null || schedules.isEmpty()) {
            cancel()
            return
        }
        val next = BillReminderPlan.nextAlarm(now).toInstant().toEpochMilli()
        val operation = pending()
        try {
            if (exactAllowed()) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
            else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
        } catch (_: SecurityException) {
            // Permission can be revoked between checking and scheduling.
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
        }
        deliver(snapshot, now, schedules)
    }

    private fun deliver(snapshot: MobileSnapshot, now: ZonedDateTime, schedules: List<ScheduledBill>) {
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Төлбөрийн сануулга", NotificationManager.IMPORTANCE_HIGH).apply {
            description = "Утасны цагийн бүс дэх давтагдашгүй төлбөрийн өмнөх өдрийн өглөөний 8 цагт"
        })
        val due = BillReminderPlan.dueTomorrow(schedules, now)
        // Remove obsolete reminders after a bill is paid, paused, edited, or deleted.
        manager.activeNotifications.filter { it.tag?.startsWith(TAG) == true && due.none { bill -> TAG + bill.id == it.tag } }
            .forEach { manager.cancel(it.tag, ID) }
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled() || manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) return
        val tomorrow = now.toLocalDate().plusDays(1)
        val seen = delivered.getStringSet("cycles", emptySet()).orEmpty().toMutableSet()
        // Retain two months of deduplication history, bounding preference growth.
        seen.removeAll { it.substringAfterLast('|') < now.toLocalDate().minusDays(60).toString() }
        for (bill in due) {
            val key = BillReminderPlan.deliveryKey(bill, tomorrow)
            if (key in seen) continue
            val open = PendingIntent.getActivity(context, 80, Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra("open", "spend")
            }, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val amount = Money.format(BillReminderPlan.amountDue(bill, tomorrow), bill.currency, precise = bill.estimatedAt != null)
            val warning = snapshot.spend.billAdvice?.takeIf { it.asOf == now.toLocalDate().toString() }?.let { BillCopy.warning(it) }
            val reserved = snapshot.spend.billAdvice?.let { BillCopy.reservedFundLine(it) }
            val message = if (bill.estimatedAt != null) "${bill.name} маргааш ($tomorrow) үлдэгдлээ $amount-өөр нөхөх тооцоотой."
                else "${bill.name} маргааш ($tomorrow) - $amount болно."
            val body = listOfNotNull(message, warning, reserved, "Таны хамгийн сүүлд синк хийсэн төлбөрийн мэдээлэлд үндэслэв.").joinToString("\n")
            val notification = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_life)
                .setContentTitle("Маргааш: ${bill.name} · ${amount}")
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setContentIntent(open)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .build()
            try {
                manager.notify(TAG + bill.id, ID, notification)
                seen.add(key)
            } catch (_: SecurityException) { /* Notification permission is off. Retry after a grant. */ }
        }
        delivered.edit().putStringSet("cycles", seen).apply()
    }

    @Synchronized
    fun cancel() {
        alarms.cancel(pending())
        manager.activeNotifications.filter { it.tag?.startsWith(TAG) == true }.forEach { manager.cancel(it.tag, ID) }
    }

    fun clear() {
        cancel()
        delivered.edit().clear().apply()
    }

    companion object {
        const val ACTION = "life.android.BILL_REMINDER"
        internal const val CHANNEL = "bill-reminders"
        private const val TAG = "bill:"
        private const val ID = 80
    }
}

class BillReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != BillReminders.ACTION) return
        val app = context.applicationContext as? LifeApp ?: return
        val container = app.container
        if (container.secrets.hasSecret()) container.billReminders.reconcile(container.cache.load())
        else container.billReminders.cancel()
    }
}
