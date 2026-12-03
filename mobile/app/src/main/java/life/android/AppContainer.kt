package life.android

import android.content.Context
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

class AppContainer(context: Context) {
    val app = context.applicationContext
    val updates = life.android.update.AppUpdates(app)
    val secrets = SecretStore(app)
    val prefs = PrefsStore(app)
    val cache = SnapshotCache(app)
    val korean = life.android.korean.KoreanRepository(secrets, prefs)
    val fastingReminders = life.android.fasting.FastingReminders(app, ::refreshListenNotification)
    val fasting = life.android.fasting.FastingRepository(app, secrets, prefs, fastingReminders)
    val movies = life.android.movies.MovieRepository(secrets, prefs)
    val desktop = life.android.desktop.DesktopRepository(secrets, prefs)
    val api = LifeApi()
    val smsSubmitter = SmsSubmitter()
    val quickCommands: QuickCommandRepository = QuickCommandRepository(
        app, secrets, prefs, ::refreshListenNotification, ::refreshAfterQuickCommand,
    )
    val notifier = ExpenseNotifier(app, prefs, fastingSnapshot = { fastingReminders.currentStatus }, quickCommands = quickCommands)
    val billReminders = life.android.notify.BillReminders(app, prefs)
    val steamReminders = life.android.notify.SteamReminders(app)
    val repository = LifeRepository(
        onFastingSnapshot = { snapshot ->
            if (!fasting.state.value.pending) fastingReminders.reconcile(snapshot)
        },
        appContext = app,
        api = api,
        secrets = secrets,
        prefs = prefs,
        cache = cache,
        notifier = notifier,
        billReminders = billReminders,
        steamReminders = steamReminders,
        smsSubmitter = smsSubmitter,
        onCredentialsCleared = { quickCommands.credentialsCleared(); korean.clear(); movies.clear(); fasting.clear(); desktop.clear() },
        onCredentialsSaved = quickCommands::credentialsSaved,
        onRelease = updates::onRelease,
        onDocumentRefresh = { paths ->
            coroutineScope {
                if (paths == null || QuickCommandRepository.COMMAND_DOCUMENT in paths || QuickCommandRepository.INBOX_DOCUMENT in paths) {
                    launch { quickCommands.refresh(paths) }
                }
                if (desktop.state.value.loaded && (paths == null || "desktop/data.json" in paths)) desktop.refresh()
                if (korean.state.value.loaded && (paths == null || "korean/data.json" in paths)) korean.refresh()
                if (paths == null) fasting.refreshIfChanged(fastingReminders.cached())
                else if ("fasting/data.json" in paths) fasting.refresh()
                if (movies.state.value.loaded && (paths == null || "movies/data.json" in paths)) movies.refresh()
            }
        },
    )

    fun onCreate() {
        prefs.initializeOnboarding(secrets.hasSecret(), life.android.sms.SmsInbox(app).hasReadPermission())
        // Retire the separate fasting notification from the previous build.
        runCatching {
            app.getSystemService(android.app.NotificationManager::class.java)
                .deleteNotificationChannel("fasting-timer")
        }
        if (secrets.hasSecret()) fasting.restoreStatus() else fastingReminders.updateStatus(null)
        repository.start()
        quickCommands.start()
    }

    private fun refreshListenNotification() {
        val state = repository.state.value
        if (secrets.hasSecret()) notifier.updateListen(state.snapshotOrNull(), state.liveOrNull())
    }

    private suspend fun refreshAfterQuickCommand() {
        repository.refreshNow()
    }
}
