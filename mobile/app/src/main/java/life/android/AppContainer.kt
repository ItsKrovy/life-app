package life.android

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import androidx.work.WorkManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import life.android.data.LifeApi
import life.android.data.LifeRepository
import life.android.data.PrefsStore
import life.android.data.SecretStore
import life.android.data.SnapshotCache
import life.android.data.SmsSubmitter
import life.android.data.liveOrNull
import life.android.data.snapshotOrNull
import life.android.notify.ExpenseNotifier
import life.android.notify.ListenService
import life.android.quickcommand.QuickCommandRepository
import life.android.security.SecuritySession
import life.android.security.SecurityState
import life.android.security.VerifiedDevice
import life.android.work.SecurityMaintenanceWorker
import life.android.work.SmsOutbox
import life.android.work.SmsOutboxRecoveryWorker

class AppContainer(context: Context) {
    val app = context.applicationContext
    val updates = life.android.update.AppUpdates(app)
    val secrets = SecretStore(app)
    private val securityScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var expires: Job? = null
    private var sessionCheck: Job? = null
    internal val security by lazy { SecuritySession(app, ::applySecuritySession, ::endEnrollment, securityScope) }
    internal val smsOutbox = SmsOutbox(app)
    val prefs = PrefsStore(app)
    val cache = SnapshotCache(app)
    val desktop = life.android.desktop.DesktopRepository(secrets, prefs)
    val api = LifeApi()
    val smsSubmitter = SmsSubmitter()
    val quickCommands: QuickCommandRepository = QuickCommandRepository(
        app, secrets, prefs, ::refreshListenNotification, ::refreshAfterQuickCommand,
    )
    val notifier = ExpenseNotifier(app, prefs, quickCommands = quickCommands)
    val billReminders = life.android.notify.BillReminders(app, prefs)
    val steamReminders = life.android.notify.SteamReminders(app)
    val electricityReminders = life.android.notify.ElectricityReminders(app, prefs)
    val repository = LifeRepository(
        appContext = app,
        api = api,
        secrets = secrets,
        prefs = prefs,
        cache = cache,
        notifier = notifier,
        billReminders = billReminders,
        steamReminders = steamReminders,
        electricityReminders = electricityReminders,
        smsSubmitter = smsSubmitter,
        onCredentialsCleared = {
            quickCommands.credentialsCleared()
            desktop.clear()
        },
        onCredentialsSaved = quickCommands::credentialsSaved,
        onAuthorizationExpired = { access -> checkSession(access) },
        onRelease = updates::onRelease,
        onDocumentRefresh = { paths ->
            coroutineScope {
                if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                    if (paths == null || "vault/shadow.json" in paths) refreshShadow()
                    return@coroutineScope
                }
                if (paths == null || QuickCommandRepository.COMMAND_DOCUMENT in paths || QuickCommandRepository.INBOX_DOCUMENT in paths) {
                    launch { quickCommands.refresh(paths) }
                }
                if (paths == null || "vault/shadow.json" in paths) launch { refreshShadow() }
                if (desktop.state.value.loaded && (paths == null || "desktop/data.json" in paths)) desktop.refresh()
            }
        },
    )

    internal suspend fun refreshShadow() {
        if (!BuildConfig.SECURITY_V2_VAULT_ENABLED || !security.vaultUnlocked.value) return
        try { security.verifyShadow(refreshOnly = true) }
        catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
        catch (_: Exception) { /* Keep the verified snapshot and allow manual retry. */ }
    }

    fun onCreate() {
        if (BuildConfig.SECURITY_V2_VAULT_ENABLED) securityScope.launch {
            security.vaultUnlocked.collect { opened ->
                if (opened) {
                    recoverSms()
                    refreshShadow()
                }
            }
        }
        if (!BuildConfig.SECURITY_V2) prefs.initializeOnboarding(secrets.hasSecret(), life.android.sms.SmsInbox(app).hasReadPermission())
        retireFastingReminders()
        if (prefs.smsSubmitEnabled) recoverSms()
        if (!BuildConfig.SECURITY_V2) {
            repository.start()
            quickCommands.start()
        }
    }

    internal fun canRestoreSession(): Boolean = BuildConfig.SECURITY_V2 && security.hasRefresh()

    internal fun networkAvailable() {
        checkSession()
        repository.reconnectRealtime()
    }

    internal fun checkSession(rejectedAccess: String? = null) {
        if (!BuildConfig.SECURITY_V2) return
        securityScope.launch {
            if (rejectedAccess != null) {
                maintainSession(rejectedAccess = rejectedAccess)
            } else {
                if (sessionCheck?.isActive == true) return@launch
                sessionCheck = launch {
                    if (!maintainSession()) SecurityMaintenanceWorker.enqueue(app)
                }
            }
        }
    }

    internal suspend fun maintainSession(background: Boolean = false, rejectedAccess: String? = null): Boolean {
        if (background && !security.hasRefresh()) return true
        security.resume(rejectedAccess)
        when (security.state.value) {
            is SecurityState.Locked -> {
                if (security.hasRefresh()) return false
                ListenService.stop(app)
                return true
            }
            is SecurityState.Active -> return security.issuerAvailable
            SecurityState.GoogleVerified -> return true
            else -> return false
        }
    }

    internal fun recoverSms() {
        if (!prefs.smsSubmitEnabled) return
        SmsOutboxRecoveryWorker.install(app)
        securityScope.launch(Dispatchers.IO) { SmsOutboxRecoveryWorker.recover(this@AppContainer) }
    }

    private fun applySecuritySession(device: VerifiedDevice?) {
        val previous = secrets.verifiedDevice(device)
        expires?.cancel()
        if (device == null) {
            if (previous != null) {
                quickCommands.credentialsCleared(preservePending = true)
                desktop.clear()
                repository.lockSecuritySession(stopListening = false)
            }
            return
        }
        if (previous?.id != device.id) {
            if (prefs.smsEnrollment != device.id) prefs.smsEnrollment = device.id
            prefs.initializeOnboarding(existingCredentials = true, life.android.sms.SmsInbox(app).hasReadPermission())
            repository.start()
            repository.onResume()
            if (!BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) quickCommands.credentialsSaved()
            recoverSms()
        }
        SecurityMaintenanceWorker.enqueue(app, device.expiresAt)
        refreshListenNotification(force = previous?.id != device.id)
        expires = securityScope.launch {
            delay(SecuritySession.renewalDelay(device.expiresAt, SystemClock.elapsedRealtime()))
            checkSession()
            delay((device.expiresAt - SystemClock.elapsedRealtime()).coerceAtLeast(0L))
            security.expire(device.access)
            checkSession()
        }
    }

    private fun endEnrollment() {
        prefs.endSmsEnrollment()
        cache.clear()
        ListenService.stop(app)
    }

    private fun retireFastingReminders() {
        val receiver = Intent().setClassName(app, "life.android.fasting.FastingReminderReceiver")
        PendingIntent.getBroadcast(app, 8104, receiver, PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE)
            ?.let { pending ->
                app.getSystemService(AlarmManager::class.java).cancel(pending)
                pending.cancel()
            }
        WorkManager.getInstance(app).cancelUniqueWork("fasting-resume")
        val notifications = app.getSystemService(NotificationManager::class.java)
        notifications.deleteNotificationChannel("fasting")
        notifications.deleteNotificationChannel("fasting-timer")
    }

    private fun refreshListenNotification(force: Boolean = false) {
        val state = repository.state.value
        if (secrets.hasSecret()) notifier.updateListen(state.snapshotOrNull(), state.liveOrNull(), force)
    }

    private suspend fun refreshAfterQuickCommand() {
        repository.refreshNow()
    }
}
