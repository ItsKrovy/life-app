package life.android.fasting

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.time.Instant
import java.time.LocalTime
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import life.android.LifeApp
import life.android.MainActivity
import life.android.R
import life.android.data.LifeJson

/** One OS alarm for the next relevant prompt. No network or one-second background loop. */
class FastingReminders(
    private val context: Context,
    private val onStatusChanged: () -> Unit = {},
) {
    private val disk = context.getSharedPreferences("fasting-reminders-v1", Context.MODE_PRIVATE)
    @Volatile var currentStatus: FastingSnapshot? = cached()
        private set
    private val alarm
        get() = context.getSystemService(AlarmManager::class.java)

    var enabled: Boolean
        get() = disk.getBoolean("enabled", true)
        set(value) {
            disk.edit().putBoolean("enabled", value).apply()
            if (!value) cancel() else reconcile(cached())
        }

    private fun intent() =
        PendingIntent.getBroadcast(
            context,
            8104,
            Intent(context, FastingReminderReceiver::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

    fun cancel() {
        alarm.cancel(intent())
    }

    fun cached(): FastingSnapshot? =
        runCatching {
                LifeJson.decodeFromString(
                    FastingSnapshot.serializer(),
                    disk.getString("snapshot", "")!!,
                )
            }
            .getOrNull()

    fun updateStatus(snapshot: FastingSnapshot?) {
        currentStatus = snapshot
        // Notification delivery must never interrupt a recorded change or cloud save.
        runCatching { onStatusChanged() }
    }

    fun reconcile(snapshot: FastingSnapshot?, now: Long = System.currentTimeMillis()) {
        cancel()
        if (snapshot == null) {
            disk.edit().remove("snapshot").apply()
            updateStatus(null)
            return
        }
        disk
            .edit()
            .putString("snapshot", LifeJson.encodeToString(FastingSnapshot.serializer(), snapshot))
            .apply()
        updateStatus(snapshot)
        if (!enabled) return
        val next =
            plan(snapshot).filter { it.at > now && it.key !in delivered() }.minByOrNull { it.at }
                ?: return
        alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.at, intent())
    }

    data class Prompt(val key: String, val at: Long, val kind: String)

    fun plan(snapshot: FastingSnapshot): List<Prompt> {
        val prompts = mutableListOf<Prompt>()
        snapshot.active
            ?.takeUnless { it.remindersMuted || it.endedAt != null }
            ?.let { s ->
                val signature = "${s.id}:${s.startedAt}:${s.plannedDurationSeconds}"
                if (snapshot.settings.goalReminder)
                    prompts += Prompt("$signature:goal", s.plannedEnd(), "goal")
                if (snapshot.settings.milestoneReminders)
                    for (m in
                        listOf(
                            240L,
                            480,
                            720,
                            960,
                            1080,
                            1200,
                            1440,
                            2160,
                            2880,
                            4320,
                            7200,
                        )) prompts +=
                        Prompt(
                            "$signature:milestone-$m",
                            Instant.parse(s.startedAt).toEpochMilli() + m * 60000,
                            "reading",
                        )
                if (snapshot.settings.checkInReminders) {
                    val elapsed = s.elapsed(System.currentTimeMillis())
                    val next = (elapsed / 14400).coerceAtLeast(1)
                    for (n in listOf(next, next + 1)) prompts +=
                        Prompt(
                            "$signature:check-$n",
                            Instant.parse(s.startedAt).toEpochMilli() + n * 14400000,
                            "check-in",
                        )
                }
            }
        snapshot.futureReminder?.let {
            prompts += Prompt("planned:${it.id}", Instant.parse(it.at).toEpochMilli(), "plan")
        }
        return prompts
    }

    private fun delivered() = disk.getStringSet("delivered", emptySet()).orEmpty()

    fun deliver(snapshot: FastingSnapshot?) {
        if (snapshot == null || !enabled) return
        val now = System.currentTimeMillis()
        val due =
            plan(snapshot)
                .filter { it.at <= now && now - it.at < 120000 && it.key !in delivered() }
                .sortedByDescending { if (it.kind == "goal") Long.MAX_VALUE else it.at }
                .firstOrNull() ?: return
        val ledger = (delivered() + due.key).toList().takeLast(2000).toSet()
        disk.edit().putStringSet("delivered", ledger).commit()
        val t = LocalTime.now().toString().take(5)
        val p = snapshot.settings
        val quiet =
            if (p.quietStart < p.quietEnd) t >= p.quietStart && t < p.quietEnd
            else p.quietStart > p.quietEnd && (t >= p.quietStart || t < p.quietEnd)
        if (
            quiet ||
                (Build.VERSION.SDK_INT >= 33 &&
                    context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
                        PackageManager.PERMISSION_GRANTED)
        )
            return
        context
            .getSystemService(NotificationManager::class.java)
            .createNotificationChannel(
                NotificationChannel(
                    "fasting",
                    "Planned time",
                    NotificationManager.IMPORTANCE_DEFAULT,
                )
            )
        val open =
            PendingIntent.getActivity(
                context,
                8105,
                Intent(context, MainActivity::class.java).putExtra("open", "fasting"),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        val detail =
            when (due.kind) {
                "goal" -> "Your planned time is here"
                "plan" -> "Your planned reminder is here"
                "check-in" -> "A moment to check in"
                else -> "A reading checkpoint is available"
            }
        val notification =
            NotificationCompat.Builder(context, "fasting")
                .setSmallIcon(R.drawable.ic_stat_life)
                .setContentTitle(detail)
                .setContentText(
                    if (p.lockScreenDetails) "Open your fasting companion when you are ready."
                    else "Open Life when you are ready."
                )
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setAutoCancel(true)
                .setContentIntent(open)
                .build()
        runCatching { NotificationManagerCompat.from(context).notify(8104, notification) }
    }
}

class FastingReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                val app = context.applicationContext as? LifeApp ?: return@launch
                // Confirm remote cancellations before delivering a possibly stale alarm.
                val fresh =
                    withTimeoutOrNull(8000) { app.container.repository.refreshNow() } == true
                if (fresh)
                    app.container.fastingReminders.deliver(app.container.fastingReminders.cached())
            } finally {
                pending.finish()
            }
        }
    }
}

class FastingRefreshWorker(context: Context, params: androidx.work.WorkerParameters) :
    androidx.work.CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as? LifeApp ?: return Result.failure()
        return if (app.container.repository.refreshNow()) Result.success() else Result.retry()
    }

    companion object {
        fun enqueue(context: Context) {
            androidx.work.WorkManager.getInstance(context)
                .enqueueUniqueWork(
                    "fasting-resume",
                    androidx.work.ExistingWorkPolicy.REPLACE,
                    androidx.work
                        .OneTimeWorkRequestBuilder<FastingRefreshWorker>()
                        .setConstraints(
                            androidx.work.Constraints.Builder()
                                .setRequiredNetworkType(androidx.work.NetworkType.CONNECTED)
                                .build()
                        )
                        .build(),
                )
        }
    }
}
