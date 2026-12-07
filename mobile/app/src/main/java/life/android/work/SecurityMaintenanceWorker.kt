package life.android.work

import android.content.Context
import android.os.SystemClock
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import life.android.LifeApp
import life.android.security.SecuritySession
import java.util.concurrent.TimeUnit

class SecurityMaintenanceWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.Main.immediate) {
        val container = (applicationContext as LifeApp).container
        if (container.maintainSession(background = true)) Result.success() else Result.retry()
    }

    companion object {
        internal fun enqueue(context: Context, expiresAt: Long? = null) {
            val delay = expiresAt?.let {
                SecuritySession.renewalDelay(it, SystemClock.elapsedRealtime())
            } ?: 0
            WorkManager.getInstance(context).enqueueUniqueWork(
                "life.session.${expiresAt ?: "resume"}", ExistingWorkPolicy.KEEP,
                OneTimeWorkRequestBuilder<SecurityMaintenanceWorker>()
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setInitialDelay(delay, TimeUnit.MILLISECONDS)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                    .build(),
            )
        }
    }
}
