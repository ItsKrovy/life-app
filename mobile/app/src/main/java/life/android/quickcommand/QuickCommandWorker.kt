package life.android.quickcommand

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import life.android.LifeApp
import java.util.concurrent.TimeUnit

class QuickCommandWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val session = inputData.getString(SESSION) ?: return@withContext Result.success()
        val container = (applicationContext as? LifeApp)?.container ?: return@withContext Result.failure()
        if (container.quickCommands.drain(session)) Result.retry() else Result.success()
    }

    companion object {
        private const val WORK = "life.quick-command.outbox"
        private const val SESSION = "session"

        internal fun schedule(app: Context, session: String, append: Boolean, await: Boolean = false) {
            val request = OneTimeWorkRequestBuilder<QuickCommandWorker>()
                .setInputData(workDataOf(SESSION to session))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
                .build()
            runCatching {
                // Appending on new submission covers the moment a prior drain observes an empty
                // outbox but WorkManager still considers it running. Startup resumes orphaned work.
                val result = WorkManager.getInstance(app).enqueueUniqueWork(
                    WORK, if (append) ExistingWorkPolicy.APPEND_OR_REPLACE else ExistingWorkPolicy.KEEP, request,
                )
                if (await) result.result.get(4, TimeUnit.SECONDS)
            }
        }

        internal fun cancel(app: Context) {
            runCatching { WorkManager.getInstance(app).cancelUniqueWork(WORK) }
        }
    }
}
