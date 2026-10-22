package life.android

import android.content.Context
import life.android.data.LifeApi
import life.android.data.LifeRepository
import life.android.data.PrefsStore
import life.android.data.SecretStore
import life.android.data.SnapshotCache
import life.android.data.SmsSubmitter
import life.android.notify.ExpenseNotifier

class AppContainer(context: Context) {
    val app = context.applicationContext
    val secrets = SecretStore(app)
    val prefs = PrefsStore(app)
    val cache = SnapshotCache(app)
    val korean = life.android.korean.KoreanRepository(secrets, prefs)
    val fastingReminders = life.android.fasting.FastingReminders(app)
    val fasting = life.android.fasting.FastingRepository(app, secrets, prefs, fastingReminders)
    val movies = life.android.movies.MovieRepository(secrets, prefs)
    val api = LifeApi()
    val smsSubmitter = SmsSubmitter()
    val notifier = ExpenseNotifier(app, prefs)
    val billReminders = life.android.notify.BillReminders(app, prefs)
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
        smsSubmitter = smsSubmitter,
        onCredentialsCleared = { korean.clear(); movies.clear(); fasting.clear() },
        onDocumentRefresh = { paths ->
            if (korean.state.value.loaded && (paths == null || "korean/data.json" in paths)) korean.refresh()
            if (paths == null || "fasting/data.json" in paths) fasting.refresh()
            if (movies.state.value.loaded && (paths == null || "movies/data.json" in paths)) movies.refresh()
        },
    )

    fun onCreate() {
        if (secrets.hasSecret()) fasting.restoreStatus() else fastingReminders.updateStatus(null)
        repository.start()
    }
}
