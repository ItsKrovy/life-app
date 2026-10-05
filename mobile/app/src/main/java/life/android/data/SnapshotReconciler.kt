package life.android.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Coalesce live changes without cancelling a GET that is already running. */
internal class SnapshotReconciler(
    private val scope: CoroutineScope,
    private val refresh: suspend () -> Unit,
) {
    private val requests = Channel<Unit>(Channel.CONFLATED)
    private var job: Job? = null

    @Synchronized
    fun request() {
        requests.trySend(Unit)
        if (job?.isActive == true) return
        job = scope.launch {
            for (request in requests) {
                delay(2_500)
                // Changes during the debounce are covered by this GET. Changes
                // during the GET remain queued for one more pass afterwards.
                while (requests.tryReceive().isSuccess) { /* drain burst */ }
                refresh()
            }
        }
    }

    @Synchronized
    fun cancel() {
        job?.cancel()
        job = null
        while (requests.tryReceive().isSuccess) { /* discard old session */ }
    }
}
