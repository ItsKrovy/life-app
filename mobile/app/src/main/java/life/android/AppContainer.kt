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
    val movies = life.android.movies.MovieRepository(secrets, prefs)
    val api = LifeApi()
    val smsSubmitter = SmsSubmitter()
    val notifier = ExpenseNotifier(app, prefs)
    val billReminders = life.android.notify.BillReminders(app, prefs)
    val repository = LifeRepository(
        appContext = app,
        api = api,
        secrets = secrets,
        prefs = prefs,
        cache = cache,
        notifier = notifier,
        billReminders = billReminders,
        smsSubmitter = smsSubmitter,
        onCredentialsCleared = { korean.clear(); movies.clear() },
        onDocumentRefresh = { paths ->
            if (korean.state.value.loaded && (paths == null || "korean/data.json" in paths)) korean.refresh()
            if (movies.state.value.loaded && (paths == null || "movies/data.json" in paths)) movies.refresh()
        },
    )

    fun onCreate() {
        repository.start()
    }
}
