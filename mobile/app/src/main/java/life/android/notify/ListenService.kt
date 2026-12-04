package life.android.notify

import kotlinx.coroutines.launch
import kotlinx.coroutines.cancel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import life.android.LifeApp
import life.android.BuildConfig
import life.android.R
import life.android.data.liveOrNull
import life.android.data.snapshotOrNull

class ListenService : Service() {
    private val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Main)

    override fun onCreate() {
        super.onCreate()
        scope.launch {
            while (true) {
                kotlinx.coroutines.delay(15_000)
                val container = (application as? LifeApp)?.container ?: continue
                if (BuildConfig.SECURITY_V2 && !container.secrets.hasSecret()) {
                    stopSelf()
                    break
                }
                val state = container.repository.state.value
                state.snapshotOrNull()?.let { container.notifier.updateListen(it, state.liveOrNull()) }
            }
        }
    }

    override fun onDestroy() {
        active.value = false
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // If we got here via startForegroundService, startForeground MUST run
        // or the system kills the process. Do not return / stopSelf first.
        ensureChannel()
        val app = application as? LifeApp
        val authorized = !BuildConfig.SECURITY_V2 || app?.container?.secrets?.hasSecret() == true
        val state = app?.container?.repository?.state?.value.takeIf { authorized }
        val notification = try {
            app?.container?.notifier?.listenNotification(
                state?.snapshotOrNull(),
                state?.liveOrNull(),
            ) ?: fallbackNotification()
        } catch (_: Throwable) {
            fallbackNotification()
        }
        ServiceCompat.startForeground(
            this,
            ExpenseNotifier.LISTEN_ID,
            notification,
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
        )
        if (!authorized || app == null || !app.container.prefs.keepListening || !app.container.notifier.canPost()) {
            stopSelf()
            return START_NOT_STICKY
        }
        active.value = true
        app.container.repository.ensureRealtime()
        return START_STICKY
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < 26) return
        val manager = getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(
            NotificationChannel(
                ExpenseNotifier.CHANNEL_LISTEN,
                getString(R.string.channel_listen_name),
                NotificationManager.IMPORTANCE_LOW,
            ),
        )
    }

    private fun fallbackNotification(): Notification =
        NotificationCompat.Builder(this, ExpenseNotifier.CHANNEL_LISTEN)
            .setSmallIcon(R.drawable.ic_stat_life)
            .setContentTitle(getString(R.string.listen_title))
            .setContentText(getString(R.string.listen_text))
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

    companion object {
        private val active = kotlinx.coroutines.flow.MutableStateFlow(false)
        internal val running: kotlinx.coroutines.flow.StateFlow<Boolean> = active
        const val ACTION_REPOST = "life.android.REPOST_LISTEN"

        fun start(context: Context) {
            val appCtx = context.applicationContext
            val app = appCtx as? LifeApp
            if (app != null && (!app.container.notifier.canPost() ||
                    appCtx.getSystemService(NotificationManager::class.java)
                        .getNotificationChannel(ExpenseNotifier.CHANNEL_LISTEN)?.importance == NotificationManager.IMPORTANCE_NONE)) {
                return
            }
            val intent = Intent(appCtx, ListenService::class.java)
            try {
                ContextCompat.startForegroundService(appCtx, intent)
            } catch (_: Exception) {
                // Android 12+ rejects some background FGS starts. Do not crash.
            }
        }

        fun stop(context: Context) {
            runCatching {
                context.stopService(Intent(context.applicationContext, ListenService::class.java))
            }
        }
    }
}
