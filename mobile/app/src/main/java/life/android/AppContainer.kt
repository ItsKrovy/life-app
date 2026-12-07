package life.android

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.work.WorkManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import life.android.data.LifeApi
import life.android.data.LifeRepository
import life.android.data.PrefsStore
import life.android.data.SecretStore
import life.android.data.SnapshotCache
import life.android.data.SmsSubmitter
import life.android.data.liveOrNull
import life.android.data.snapshotOrNull
import life.android.notify.ExpenseNotifier
import life.android.quickcommand.QuickCommandRepository
import life.android.security.SecuritySession
import life.android.security.VerifiedDevice

class AppContainer(context: Context) {
    val app = context.applicationContext
    val updates = life.android.update.AppUpdates(app)
    val secrets = SecretStore(app)
    private val securityScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    internal val security by lazy { SecuritySession(app, ::applySecuritySession) }
    val prefs = PrefsStore(app)
    val cache = SnapshotCache(app)
    val desktop = life.android.desktop.DesktopRepository(secrets, prefs)
    val api = LifeApi()
    val smsSubmitter = SmsSubmitter()
    val quickCommands: QuickCommandRepository = QuickCommandRepository(
        app, secrets, prefs, ::refreshListenNotification, ::refreshAfterQuickCommand,
    )
    val notifier = ExpenseNotifier(app, prefs, quickCommands = quickCommands)
    val billReminders = life.android.notify.BillReminders(app, prefs)
    val steamReminders = life.android.notify.SteamReminders(app)
    val electricityReminders = life.android.notify.ElectricityReminders(app, prefs)
    val repository = LifeRepository(
        appContext = app,
        api = api,
        secrets = secrets,
        prefs = prefs,
        cache = cache,
        notifier = notifier,
        billReminders = billReminders,
        steamReminders = steamReminders,
        electricityReminders = electricityReminders,
        smsSubmitter = smsSubmitter,
        onCredentialsCleared = {
            quickCommands.credentialsCleared()
            desktop.clear()
        },
        onCredentialsSaved = quickCommands::credentialsSaved,
        onAuthorizationExpired = { access -> securityScope.launch { security.resume(access) } },
        onRelease = updates::onRelease,
        onDocumentRefresh = { paths ->
            coroutineScope {
                if (paths == null || QuickCommandRepository.COMMAND_DOCUMENT in paths || QuickCommandRepository.INBOX_DOCUMENT in paths) {
                    launch { quickCommands.refresh(paths) }
                }
                if (desktop.state.value.loaded && (paths == null || "desktop/data.json" in paths)) desktop.refresh()
            }
        },
    )

    fun onCreate() {
        if (!BuildConfig.SECURITY_V2) prefs.initializeOnboarding(secrets.hasSecret(), life.android.sms.SmsInbox(app).hasReadPermission())
        retireFastingReminders()
        if (!BuildConfig.SECURITY_V2) {
            repository.start()
            quickCommands.start()
        }
    }

    private fun applySecuritySession(device: VerifiedDevice?) {
        val previous = secrets.verifiedDevice(device)
        if (device == null) {
            if (previous != null) {
                quickCommands.credentialsCleared(preservePending = true)
                desktop.clear()
                repository.lockSecuritySession()
            }
        } else if (previous?.id != device.id) {
            prefs.initializeOnboarding(existingCredentials = true, life.android.sms.SmsInbox(app).hasReadPermission())
            repository.start()
            repository.onResume()
            quickCommands.credentialsSaved()
        }
    }

    private fun retireFastingReminders() {
        val receiver = Intent().setClassName(app, "life.android.fasting.FastingReminderReceiver")
        PendingIntent.getBroadcast(app, 8104, receiver, PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
            ?.let { pending ->
                app.getSystemService(AlarmManager::class.java).cancel(pending)
                pending.cancel()
            }
        WorkManager.getInstance(app).cancelUniqueWork("fasting-resume")
        val notifications = app.getSystemService(NotificationManager::class.java)
        notifications.deleteNotificationChannel("fasting")
        notifications.deleteNotificationChannel("fasting-timer")
    }

    private fun refreshListenNotification() {
        val state = repository.state.value
        if (secrets.hasSecret()) notifier.updateListen(state.snapshotOrNull(), state.liveOrNull())
    }

    private suspend fun refreshAfterQuickCommand() {
        repository.refreshNow()
    }
}
