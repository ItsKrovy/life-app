package life.android

import android.content.Context
import life.android.data.LifeApi
import life.android.data.LifeRepository
import life.android.data.PrefsStore
import life.android.data.SecretStore
import life.android.data.SnapshotCache
import life.android.data.SmsSubmitter
import life.android.data.liveOrNull
import life.android.data.snapshotOrNull
import life.android.notify.ExpenseNotifier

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
    val notifier = ExpenseNotifier(app, prefs, fastingSnapshot = { fastingReminders.currentStatus })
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
        onCredentialsCleared = { korean.clear(); movies.clear(); fasting.clear(); desktop.clear() },
        onRelease = updates::onRelease,
        onDocumentRefresh = { paths ->
            if (desktop.state.value.loaded && (paths == null || "desktop/data.json" in paths)) desktop.refresh()
            if (korean.state.value.loaded && (paths == null || "korean/data.json" in paths)) korean.refresh()
            if (paths == null) fasting.refreshIfChanged(fastingReminders.cached())
            else if ("fasting/data.json" in paths) fasting.refresh()
            if (movies.state.value.loaded && (paths == null || "movies/data.json" in paths)) movies.refresh()
        },
    )

    fun onCreate() {
        // Retire the separate fasting notification from the previous build.
        runCatching {
            app.getSystemService(android.app.NotificationManager::class.java)
                .deleteNotificationChannel("fasting-timer")
        }
        if (secrets.hasSecret()) fasting.restoreStatus() else fastingReminders.updateStatus(null)
        repository.start()
    }

    private fun refreshListenNotification() {
        val state = repository.state.value
        state.snapshotOrNull()?.let { notifier.updateListen(it, state.liveOrNull()) }
    }
}
