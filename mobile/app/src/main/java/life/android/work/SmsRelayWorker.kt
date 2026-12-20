package life.android.work

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import life.android.AppContainer
import life.android.BuildConfig
import life.android.LifeApp
import life.android.data.MobileCredential
import life.android.data.SmsSubmitter
import life.android.security.SecurityState
import life.android.sms.SmsSenderFilter
import java.util.concurrent.TimeUnit

class SmsRelayWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val container = (applicationContext as LifeApp).container
        try {
            val id = inputData.getString(ID) ?: migrate(container) ?: return@withContext Result.success()
            if (!SmsOutbox.validId(id)) return@withContext Result.failure()
            deliver(container, id)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            Log.w("SmsRelayWorker", "SMS outbox is temporarily unavailable")
            Result.retry()
        }
    }

    private fun migrate(container: AppContainer): String? {
        val name = inputData.getString("sms_file") ?: return null
        val baseUrl = inputData.getString("base_url") ?: return null
        val device = inputData.getString("credential_session") ?: return null
        return container.smsOutbox.migrate(name, baseUrl, device, container.prefs.smsCaptureId)
    }

    private suspend fun deliver(container: AppContainer, id: String): Result {
        val entry = container.smsOutbox.read(id) ?: return Result.success()
        val prefs = container.prefs
        if (entry.captureId != prefs.smsCaptureId || entry.baseUrl != prefs.baseUrl) {
            container.smsOutbox.hold(id)
            return Result.success()
        }
        if (!prefs.smsSubmitEnabled || ContextCompat.checkSelfPermission(applicationContext, Manifest.permission.RECEIVE_SMS)
            != PackageManager.PERMISSION_GRANTED
        ) return Result.success()
        if (!SmsSenderFilter.isAllowed(entry.payload.sender, prefs.smsAllowedSenders)) {
            container.smsOutbox.hold(id)
            return Result.success()
        }

        val account = if (BuildConfig.SECURITY_V2) credential(container) else container.secrets.mobileCredential()
        if (account == null) {
            // Keep the SMS in the outbox through issuer failures and while genuine sign-in
            // is required. A usable session also wakes the local outbox on restoration.
            return if (BuildConfig.SECURITY_V2 && container.security.state.value is SecurityState.Locked) {
                Result.success()
            } else {
                Result.retry()
            }
        }
        if ((entry.device != null && entry.device != account.sessionId) || entry.captureId != prefs.smsCaptureId) {
            container.smsOutbox.hold(id)
            return Result.success()
        }
        if (!prefs.smsSubmitEnabled || prefs.baseUrl != entry.baseUrl ||
            container.secrets.mobileCredential()?.sessionId != account.sessionId
        ) return Result.retry()
        // Include queued legacy entries. Unsupported or unbound messages are
        // held for review without ever passing through the cleartext sender.
        fun refreshPermitted() = !entry.viaBalanceRefresh || (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY &&
            prefs.smsBalanceEnabled && ContextCompat.checkSelfPermission(applicationContext,
                Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED)
        if (!refreshPermitted()) return Result.success()
        val bankProtected = BuildConfig.SECURITY_V2_ENCRYPTED_ONLY || entry.protectedBank || entry.sealed != null ||
            (prefs.protectBankSms && life.android.sms.SmsMatch.looksLikeBank(entry.payload.message))
        val result = if (bankProtected) {
            if (!BuildConfig.SECURITY_V2_VAULT_ENABLED || entry.baseUrl != BuildConfig.SECURITY_V2_HUB ||
                entry.device == null || entry.device != account.sessionId) {
                container.smsOutbox.hold(id)
                return Result.success()
            }
            if (!container.security.vaultUnlocked.value) {
                if (!container.security.canResumeVault) return Result.success()
                withContext(Dispatchers.Main.immediate) { container.maintainSession() }
                if (!container.security.vaultUnlocked.value ||
                    container.secrets.mobileCredential()?.secret != account.secret) return Result.retry()
            }
            val observation = life.android.sms.protectedObservation(entry.payload, BuildConfig.SECURITY_V2_ENCRYPTED_ONLY, entry.viaBalanceRefresh) ?: run {
                container.smsOutbox.hold(id)
                return Result.success()
            }
            val encrypted = container.security.protectSms(id, observation, entry.sealed)
            if (entry.sealed == null) container.smsOutbox.stageProtected(id, entry, encrypted)
            if (!container.security.vaultUnlocked.value || !refreshPermitted() || prefs.baseUrl != entry.baseUrl ||
                ContextCompat.checkSelfPermission(applicationContext, Manifest.permission.RECEIVE_SMS) != PackageManager.PERMISSION_GRANTED ||
                !prefs.smsSubmitEnabled || entry.captureId != prefs.smsCaptureId ||
                container.secrets.mobileCredential()?.sessionId != entry.device ||
                !SmsSenderFilter.isAllowed(entry.payload.sender, prefs.smsAllowedSenders)) return Result.retry()
            container.smsSubmitter.relayProtected(account.secret, encrypted)
        } else if (BuildConfig.SECURITY_V2) {
            container.smsSubmitter.relayAsDevice(entry.baseUrl, account.secret, entry.payload)
        } else {
            val secret = container.secrets.getSmsSecret() ?: return Result.success()
            container.smsSubmitter.submit(entry.baseUrl, secret, entry.payload)
        }
        return when (result) {
            is SmsSubmitter.Result.Accepted -> {
                container.smsOutbox.remove(id)
                if (entry.captureId == prefs.smsCaptureId) prefs.lastSmsSubmission = System.currentTimeMillis()
                Result.success()
            }
            is SmsSubmitter.Result.Network -> Result.retry()
            is SmsSubmitter.Result.Rejected -> when (result.code) {
                400, 422 -> {
                    container.smsOutbox.hold(id)
                    Log.w("SmsRelayWorker", "SMS retained after validation rejection")
                    Result.success()
                }
                401 -> {
                    if (BuildConfig.SECURITY_V2) withContext(Dispatchers.Main.immediate) {
                        container.maintainSession(rejectedAccess = account.secret)
                    }
                    if (BuildConfig.SECURITY_V2 && container.security.state.value is SecurityState.Locked) {
                        Result.success()
                    } else {
                        Result.retry()
                    }
                }
                else -> Result.retry()
            }
        }
    }

    private suspend fun credential(container: AppContainer): MobileCredential? {
        container.secrets.mobileCredential()?.let { return it }
        return withContext(Dispatchers.Main.immediate) {
            container.maintainSession()
            container.secrets.mobileCredential()
        }
    }

    companion object {
        private const val ID = "id"

        internal fun schedule(context: Context, id: String, immediate: Boolean = false) =
            WorkManager.getInstance(context).enqueueUniqueWork(
                "life.sms.$id", ExistingWorkPolicy.KEEP,
                OneTimeWorkRequestBuilder<SmsRelayWorker>()
                    .setInputData(workDataOf(ID to id))
                    .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
                    .apply {
                        if (immediate && Build.VERSION.SDK_INT >= 31) {
                            setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                        }
                    }.build(),
            )
    }
}

// Only looks for local files. It covers a process death between encrypting a message and the
// WorkManager transaction, including when the app is never opened after the broadcast.
class SmsOutboxRecoveryWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        recover((applicationContext as LifeApp).container)
        Result.success()
    }

    companion object {
        internal fun install(context: Context) {
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                "life.sms.recover", ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<SmsOutboxRecoveryWorker>(15, TimeUnit.MINUTES).build(),
            )
        }

        internal fun recover(container: AppContainer) {
            try {
                container.smsOutbox.updateHeldCount()
                if (!container.prefs.smsSubmitEnabled) return
                if (BuildConfig.SECURITY_V2 && container.security.state.value is SecurityState.Locked) return
                container.smsOutbox.pendingIds().forEach { SmsRelayWorker.schedule(container.app, it) }
            } catch (_: Exception) {
                Log.w("SmsRelayWorker", "Could not resume the local SMS outbox")
            }
        }
    }
}
