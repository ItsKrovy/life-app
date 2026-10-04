package life.android.work

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import life.android.LifeApp
import life.android.data.QuarterHour
import java.util.concurrent.TimeUnit

class RefreshWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext as? LifeApp ?: return Result.success()
        if (!app.container.secrets.hasSecret()) return Result.success()
        // Chain to the next wall-clock boundary before starting network I/O.
        schedule(applicationContext)
        app.container.repository.refreshScheduled()
        app.container.korean.refresh()
        // No automatic off-grid retry; Pusher or the next boundary recovers.
        return Result.success()
    }

    companion object {
        private const val TAG = "life-quarter-hour-refresh"
        fun schedule(context: Context) {
            runCatching {
                val manager = WorkManager.getInstance(context)
                manager.cancelUniqueWork("life-refresh") // retire the old drifting periodic job
                val now = System.currentTimeMillis()
                val next = QuarterHour.next(now)
                val request = OneTimeWorkRequestBuilder<RefreshWorker>()
                    .setInitialDelay(next - now, TimeUnit.MILLISECONDS)
                    .addTag(TAG)
                    .build()
                manager.enqueueUniqueWork("$TAG-$next", ExistingWorkPolicy.KEEP, request)
            }
        }
        fun cancel(context: Context) {
            runCatching {
                val manager = WorkManager.getInstance(context)
                manager.cancelUniqueWork("life-refresh")
                manager.cancelAllWorkByTag(TAG)
            }
        }
    }
}
