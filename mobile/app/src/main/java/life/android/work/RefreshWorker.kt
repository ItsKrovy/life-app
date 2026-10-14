package life.android.work

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkManager
import androidx.work.WorkerParameters

class RefreshWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        // Keep this class so persisted jobs from older installs retire safely.
        cancel(applicationContext)
        return Result.success()
    }

    companion object {
        private const val TAG = "life-quarter-hour-refresh"
        fun cancel(context: Context) {
            runCatching {
                val manager = WorkManager.getInstance(context)
                manager.cancelUniqueWork("life-refresh")
                manager.cancelAllWorkByTag(TAG)
            }
        }
    }
}
