package life.android.work

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.CoroutineWorker
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import life.android.LifeApp
import life.android.BuildConfig
import life.android.data.LifeJson
import life.android.data.SmsPayload
import life.android.data.SmsSubmitter
import life.android.sms.SmsSenderFilter
import life.android.sms.SmsMatch
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

class SmsRelayWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val name = inputData.getString(FILE) ?: return@withContext Result.failure()
        if (!name.matches(Regex("sms-[a-zA-Z0-9-]+\\.json"))) return@withContext Result.failure()
        val file = File(outbox(applicationContext), name)
        val container = (applicationContext as? LifeApp)?.container ?: return@withContext Result.failure()
        val baseUrl = inputData.getString(BASE_URL)
        val account = container.secrets.mobileCredential()
        val session = inputData.getString(SESSION)
        if (BuildConfig.SECURITY_V2 && account == null && container.prefs.smsSubmitEnabled && baseUrl == container.prefs.baseUrl) {
            return@withContext Result.retry()
        }
        // Recheck consent at execution time; queued work may run after sign-out
        // or a server change. Never persist credentials with the job.
        if (!container.prefs.smsSubmitEnabled || baseUrl != container.prefs.baseUrl ||
            ContextCompat.checkSelfPermission(applicationContext, Manifest.permission.RECEIVE_SMS) !=
            PackageManager.PERMISSION_GRANTED || account == null || (session != null && session != account.sessionId)
        ) {
            file.delete()
            return@withContext Result.success()
        }
        val payload = try {
            LifeJson.decodeFromString(SmsPayload.serializer(), file.readText())
        } catch (_: Exception) {
            Log.e("SmsRelayWorker", "Could not read queued SMS")
            file.delete()
            return@withContext Result.failure()
        }
        val secret = if (BuildConfig.SECURITY_V2) account.secret else container.secrets.getSmsSecret()
        if (secret == null) {
            file.delete()
            return@withContext Result.success()
        }
        // Apply the current list to retries and work queued by older versions too.
        if (!SmsSenderFilter.isAllowed(payload.sender, container.prefs.smsAllowedSenders) ||
            !SmsMatch.isRelayMessage(payload.message) || account.sessionId != container.secrets.mobileCredential()?.sessionId
        ) {
            file.delete()
            return@withContext Result.success()
        }
        val result = if (BuildConfig.SECURITY_V2) container.smsSubmitter.relayAsDevice(baseUrl!!, secret, payload)
        else container.smsSubmitter.submit(baseUrl!!, secret, payload)
        val retry = when (result) {
            is SmsSubmitter.Result.Accepted -> false
            is SmsSubmitter.Result.Network -> true
            is SmsSubmitter.Result.Rejected -> result.code == 429 || result.code >= 500
        }
        if (BuildConfig.SECURITY_V2 && result is SmsSubmitter.Result.Rejected && result.code == 401) {
            withContext(Dispatchers.Main.immediate) { container.security.resume() }
            if (container.secrets.mobileCredential()?.sessionId == account.sessionId) return@withContext Result.retry()
        }
        if (retry && runAttemptCount < 3) return@withContext Result.retry()
        file.delete()
        if (result is SmsSubmitter.Result.Accepted) {
            if (baseUrl == container.prefs.baseUrl && (BuildConfig.SECURITY_V2 || secret == container.secrets.getSmsSecret()) &&
                account.sessionId == container.secrets.mobileCredential()?.sessionId
            ) container.prefs.lastSmsSubmission = System.currentTimeMillis()
            Result.success()
        } else {
            Log.w("SmsRelayWorker", "SMS relay failed after ${runAttemptCount + 1} attempt(s)")
            Result.failure()
        }
    }

    companion object {
        private const val FILE = "sms_file"
        private const val BASE_URL = "base_url"
        private const val SESSION = "credential_session"

        private fun outbox(context: Context) = File(context.noBackupFilesDir, "sms-outbox")

        // Called on an IO thread. Store the body privately in a file because
        // multipart SMS can exceed WorkManager's 10 KB input-data limit.
        fun enqueue(context: Context, baseUrl: String, session: String, payload: SmsPayload) {
            val directory = outbox(context)
            check(directory.isDirectory || directory.mkdirs()) { "SMS гадаад хайрцаг үүсгэж чадаагүй" }
            val file = File.createTempFile("sms-", ".json", directory)
            try {
                file.writeText(LifeJson.encodeToString(SmsPayload.serializer(), payload))
                val request = OneTimeWorkRequestBuilder<SmsRelayWorker>()
                    .setInputData(workDataOf(FILE to file.name, BASE_URL to baseUrl, SESSION to session))
                    .apply {
                        // Earlier Android versions emulate expedited jobs with
                        // a foreground service. Use ordinary work there so SMS
                        // relay does not need to start another foreground service.
                        if (Build.VERSION.SDK_INT >= 31) {
                            setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                        }
                    }
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
                    .build()
                try {
                    WorkManager.getInstance(context).enqueue(request).result.get(5, TimeUnit.SECONDS)
                } catch (_: TimeoutException) {
                    // Enqueue continues independently. Keep its file and release
                    // the broadcast instead of waiting past its time budget.
                    Log.w("SmsRelayWorker", "SMS queue persistence is taking longer than expected")
                }
            } catch (e: Exception) {
                file.delete()
                throw e
            }
        }
    }
}
