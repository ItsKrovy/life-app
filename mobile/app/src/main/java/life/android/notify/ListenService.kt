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
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import life.android.LifeApp
import life.android.BuildConfig
import life.android.R
import life.android.data.liveOrNull
import life.android.data.snapshotOrNull
import life.android.security.SecurityState

class ListenService : Service() {
    private val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Main)

    private val container get() = (application as LifeApp).container
    private val connectivity get() = getSystemService(ConnectivityManager::class.java)
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { container.networkAvailable() }
    }
    private var watchingNetwork = false

    override fun onCreate() {
        super.onCreate()
        if (BuildConfig.SECURITY_V2) {
            watchingNetwork = runCatching { connectivity.registerDefaultNetworkCallback(network) }.isSuccess
            scope.launch {
                container.security.state.collect {
                    if (it is SecurityState.Locked && !container.canRestoreSession()) stopSelf()
                    else if (active.value && !container.secrets.hasSecret()) showForeground()
                }
            }
        }
        scope.launch {
            while (true) {
                kotlinx.coroutines.delay(15_000)
                val container = (application as? LifeApp)?.container ?: continue
                if (BuildConfig.SECURITY_V2 && !container.secrets.hasSecret()) continue
                val state = container.repository.state.value
                state.snapshotOrNull()?.let { container.notifier.updateListen(it, state.liveOrNull()) }
            }
        }
    }

    override fun onDestroy() {
        if (watchingNetwork) runCatching { connectivity.unregisterNetworkCallback(network) }
        active.value = false
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ensureChannel()
        if (!showForeground()) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val app = application as? LifeApp
        val authorized = !BuildConfig.SECURITY_V2 || app?.container?.secrets?.hasSecret() == true
        if (app == null || (!authorized && !app.container.canRestoreSession()) ||
            (!BuildConfig.SECURITY_V2 && (!app.container.prefs.keepListening || !app.container.notifier.canPost()))
        ) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        active.value = true
        app.container.checkSession()
        app.container.repository.ensureRealtime()
        if (authorized) {
            val state = container.repository.state.value
            container.notifier.updateListen(state.snapshotOrNull(), state.liveOrNull(), force = true)
        }
        return START_STICKY
    }

    private fun showForeground(): Boolean = try {
        // Promote before doing any Keystore, session or network work.
        ServiceCompat.startForeground(this, ExpenseNotifier.LISTEN_ID, fallbackNotification(),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        true
    } catch (error: IllegalStateException) {
        Log.w("LifeBackground", "Android deferred foreground promotion (${error.javaClass.simpleName}).")
        false
    } catch (error: SecurityException) {
        Log.w("LifeBackground", "Android denied foreground promotion (${error.javaClass.simpleName}).")
        false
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
            if (!BuildConfig.SECURITY_V2 && app != null && (!app.container.notifier.canPost() ||
                    appCtx.getSystemService(NotificationManager::class.java)
                        .getNotificationChannel(ExpenseNotifier.CHANNEL_LISTEN)?.importance == NotificationManager.IMPORTANCE_NONE)) {
                return
            }
            val intent = Intent(appCtx, ListenService::class.java)
            try {
                ContextCompat.startForegroundService(appCtx, intent)
            } catch (error: IllegalStateException) {
                Log.w("LifeBackground", "Android deferred the foreground service (${error.javaClass.simpleName}).")
            } catch (error: SecurityException) {
                Log.w("LifeBackground", "Android denied the foreground service (${error.javaClass.simpleName}).")
            }
        }

        fun stop(context: Context) {
            runCatching {
                context.stopService(Intent(context.applicationContext, ListenService::class.java))
            }
        }
    }
}
