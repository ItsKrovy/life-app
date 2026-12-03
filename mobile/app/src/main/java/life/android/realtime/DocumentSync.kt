package life.android.realtime

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** One debounced refresh per event burst, with a trailing pass for changes during I/O. */
class DocumentSync(private val scope: CoroutineScope, private val refresh: suspend (Set<String>?) -> Unit) {
    private val paths = mutableSetOf<String>()
    private val seen = linkedSetOf<Pair<String, String>>()
    private var all = false
    private var job: Job? = null

    @Synchronized
    fun changed(pathname: String, operationId: String) {
        if (pathname !in DOCUMENTS || operationId.isBlank() || operationId.length > 256 || !seen.add(pathname to operationId)) return
        if (seen.size > 1000) seen.remove(seen.first())
        paths.add(pathname)
        schedule()
    }

    @Synchronized
    fun reconnect() { all = true; schedule() }

    private fun schedule() {
        if (job?.isActive == true) return
        job = scope.launch {
            while (true) {
                delay(300)
                val selected = synchronized(this@DocumentSync) {
                    val selected = if (all) null else paths.toSet()
                    all = false
                    paths.clear()
                    selected
                }
                try { refresh(selected) }
                catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { /* Cached state and manual retry remain available. */ }
                synchronized(this@DocumentSync) {
                    if (!all && paths.isEmpty()) { job = null; return@launch }
                }
            }
        }
    }

    @Synchronized
    fun cancel() { job?.cancel(); job = null; paths.clear(); seen.clear(); all = false }

    companion object {
        val SNAPSHOT_DOCUMENTS = setOf("spend/data.json", "spend/logs.json", "state/planner.json",
            "subscriptions/data.json", "status/data.json", "spend/salary-logs.json", "spend/steam-wishlist.json")
        // Fasting invalidations load its full document directly, including the
        // active session used by the notification. Do not also fetch finance data.
        val DOCUMENTS = setOf("spend/data.json", "spend/summary.json", "spend/logs.json",
            "spend/salary-logs.json", "spend/steam-wishlist.json",
            "state/planner.json", "subscriptions/data.json", "status/data.json", "korean/data.json",
            "movies/data.json", "finance/data.json", "fasting/data.json", "desktop/data.json",
            "quick-command/data.json", "life-inbox/data.json")
    }
}
