package life.android.notify

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.os.Build
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.StyleSpan
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import life.android.LifeApp
import life.android.MainActivity
import life.android.R
import life.android.data.SteamReminderPlan
import life.android.data.SteamWishlist
import java.time.Instant

class SteamReminders(private val context: Context) {
    private val alarms = context.getSystemService(AlarmManager::class.java)
    private val manager = context.getSystemService(NotificationManager::class.java)
    private val delivered = context.getSharedPreferences(CHANNEL, Context.MODE_PRIVATE)

    private fun pending() = PendingIntent.getBroadcast(
        context, ID, Intent(context, SteamReminderReceiver::class.java),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    @Synchronized
    fun reconcile(wishlist: SteamWishlist?, now: Instant = Instant.now()) {
        if (wishlist == null || wishlist.items.none { item ->
                listOfNotNull(item.manualSale, item.steamSale).any { it.deadline()?.isAfter(now) == true }
            }) {
            cancel()
            return
        }

        val next = SteamReminderPlan.nextAlarm(now).toInstant().toEpochMilli()
        val operation = pending()
        try {
            if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
            } else {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
            }
        } catch (_: SecurityException) {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, operation)
        }
        if (SteamReminderPlan.morningReached(now)) deliver(wishlist, now)
    }

    private fun deliver(wishlist: SteamWishlist, now: Instant) {
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Steam борлуулалтын сануулга", NotificationManager.IMPORTANCE_HIGH))
        val due = SteamReminderPlan.due(wishlist, now)
        clearObsolete(due.map { TAG + it.first.id }.toSet())
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled() ||
            manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) return

        val today = now.atZone(SteamReminderPlan.zone).toLocalDate().toString()
        val seen = if (delivered.getString("day", null) == today) {
            delivered.getStringSet("games", emptySet()).orEmpty().toMutableSet()
        } else {
            mutableSetOf()
        }
        val open = PendingIntent.getActivity(context, ID, Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("open", "wishlist")
        }, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        for ((item, sale) in due) {
            if (item.id in seen) continue
            val converted = sale.mntPrice(wishlist.usdToMntRate)
            val body = SpannableStringBuilder(sale.usdPrice())
                .append(if (converted == null) " · " else " = ")
            val emphasis = body.length
            if (converted != null) body.append(converted).append(" ")
            body.append(sale.countdown(now))
            body.setSpan(StyleSpan(Typeface.BOLD), emphasis, body.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)

            val notification = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_life)
                .setContentTitle("${item.name} - ${sale.percent}% хямд")
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setContentIntent(open)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_REMINDER)
                .build()
            try {
                manager.notify(TAG + item.id, ID, notification)
                seen.add(item.id)
            } catch (_: SecurityException) { /* Retry after notification permission is restored. */ }
        }
        delivered.edit().putString("day", today).putStringSet("games", seen).apply()
    }

    private fun clearObsolete(keep: Set<String> = emptySet()) {
        manager.activeNotifications.filter { it.tag?.startsWith(TAG) == true && it.tag !in keep }
            .forEach { manager.cancel(it.tag, ID) }
    }

    @Synchronized
    fun cancel() {
        alarms.cancel(pending())
        clearObsolete()
    }

    @Synchronized
    fun clear() {
        cancel()
        delivered.edit().clear().apply()
    }

    private companion object {
        const val CHANNEL = "steam-sale-reminders"
        const val TAG = "steam-wishlist:"
        const val ID = 91
    }
}

class SteamReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val app = context.applicationContext as? LifeApp ?: return
        val container = app.container
        if (container.secrets.hasSecret()) container.steamReminders.reconcile(container.cache.load()?.steamWishlist)
        else container.steamReminders.cancel()
    }
}
