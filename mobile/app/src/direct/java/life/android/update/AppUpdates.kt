package life.android.update

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.IntentCompat
import androidx.core.content.pm.PackageInfoCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import life.android.BuildConfig
import life.android.LifeApp
import life.android.MainActivity
import life.android.R
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

enum class UpdateStatus { Idle, Checking, Current, Permission, Installing, Confirm, Ready, Failed }

data class UpdateState(val status: UpdateStatus = UpdateStatus.Idle, val version: String? = null)

class AppUpdates(private val app: Context) {
    val enabled = BuildConfig.FLAVOR == "direct" && !BuildConfig.DEBUG
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val feed by lazy(::ReleaseFeed)
    private val prefs by lazy { app.getSharedPreferences("app-updates", Context.MODE_PRIVATE) }
    private val installer get() = app.packageManager.packageInstaller
    private val lock = Mutex()
    private val checks = Channel<Unit>(Channel.CONFLATED)
    private val manual = AtomicBoolean()
    private val mutableState = MutableStateFlow(UpdateState())
    val state = mutableState.asStateFlow()
    private var activeSession = -1
    private var notifiedVersion = 0
    @Volatile private var observedVersion = 0
    @Volatile private var foreground = false
    private var stagedRelease: AndroidRelease? = null
    @Volatile private var confirmation: Intent? = null

    init {
        if (enabled) scope.launch {
            for (signal in checks) {
                delay(350)
                checks.tryReceive()
                val requested = manual.getAndSet(false)
                lock.withLock {
                    try {
                        checkLatest(requested)
                    } catch (error: Exception) {
                        Log.w("LifeUpdates", "Android update check failed", error)
                        observedVersion = BuildConfig.VERSION_CODE
                        mutableState.value = UpdateState(UpdateStatus.Failed)
                    }
                }
            }
        }
    }

    fun check(userRequested: Boolean = false) {
        if (life.android.BuildConfig.SECURITY_V2_ISOLATED) return
        if (!enabled) return
        if (userRequested) manual.set(true)
        checks.trySend(Unit)
    }

    fun onRelease(versionCode: Int?) {
        if (versionCode == null || versionCode > BuildConfig.VERSION_CODE && versionCode > observedVersion) check()
    }

    fun foregroundChanged(visible: Boolean) {
        foreground = visible
        if (!visible && state.value.status == UpdateStatus.Ready) check()
    }

    fun canInstall(): Boolean = enabled && app.packageManager.canRequestPackageInstalls()

    fun permissionIntent(): Intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${app.packageName}"))

    fun confirmationIntent(): Intent? = confirmation?.let(::Intent)

    private suspend fun checkLatest(requested: Boolean) {
        val savedSession = prefs.getInt("session", -1)
        val session = if (savedSession >= 0) installer.getSessionInfo(savedSession) else null
        if (session != null && (savedSession == activeSession || session.isActive)) return
        if (session != null) installer.abandonSession(savedSession)
        if (savedSession >= 0) clearSession()
        installer.mySessions.filter { it.appPackageName == app.packageName && !it.isSealed }.forEach {
            installer.abandonSession(it.sessionId)
        }

        mutableState.value = UpdateState(UpdateStatus.Checking)
        val release = withNetworkRetry { feed.latest() } ?: throw IOException("No Android release manifest")
        if (release.versionCode <= BuildConfig.VERSION_CODE) {
            observedVersion = BuildConfig.VERSION_CODE
            mutableState.value = UpdateState(UpdateStatus.Current)
            clearNotice()
            return
        }
        observedVersion = release.versionCode
        val apk = File(app.cacheDir, "life-update.apk")
        if (stagedRelease != release || !apk.isFile) {
            stagedRelease = null
            try {
                withNetworkRetry { feed.download(release, apk) }
                verifyApk(release, apk)
                stagedRelease = release
            } catch (error: Exception) {
                apk.delete()
                throw error
            }
        }
        if (!canInstall()) {
            mutableState.value = UpdateState(UpdateStatus.Permission, release.versionName)
            notice(release.versionCode, "Автомат шинэчлэлд суулгах зөвшөөрөл өгнө үү.")
            return
        }
        // Replacing the package stops the current process. Give an open app time to save its edits.
        if (!requested && (foreground || prefs.getInt("declined", 0) == release.versionCode)) {
            mutableState.value = UpdateState(UpdateStatus.Ready, release.versionName)
            if (!foreground && prefs.getInt("declined", 0) != release.versionCode) check()
            return
        }
        clearNotice()
        install(release, apk)
    }

    private suspend fun <T> withNetworkRetry(operation: () -> T): T {
        try {
            return operation()
        } catch (_: IOException) {
            delay(1_500)
            return operation()
        }
    }

    @Suppress("DEPRECATION")
    private fun verifyApk(release: AndroidRelease, apk: File) {
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val manager = app.packageManager
        val candidate = requireNotNull(manager.getPackageArchiveInfo(apk.path, flags)) { "Invalid APK" }
        val installed = manager.getPackageInfo(app.packageName, flags)
        require(candidate.packageName == app.packageName &&
            PackageInfoCompat.getLongVersionCode(candidate) == release.versionCode.toLong() &&
            candidate.versionName == release.versionName) { "Unexpected APK identity or version" }
        fun signers(pkg: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) {
            pkg.signingInfo?.apkContentsSigners?.toSet()
        } else {
            pkg.signatures?.toSet()
        }
        val trusted = signers(installed)
        require(!trusted.isNullOrEmpty() && signers(candidate) == trusted) { "Unexpected Android signing certificate" }
    }

    private fun install(release: AndroidRelease, apk: File) {
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(app.packageName)
            setSize(release.size)
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = installer.createSession(params)
        try {
            installer.openSession(id).use { session ->
                session.openWrite("base.apk", 0, release.size).use { output ->
                    apk.inputStream().use { it.copyTo(output) }
                    session.fsync(output)
                }
                val callback = PendingIntent.getBroadcast(
                    app, id, Intent(app, UpdateInstallReceiver::class.java),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
                )
                kotlin.check(prefs.edit().putInt("session", id).putInt("versionCode", release.versionCode)
                    .putString("versionName", release.versionName).commit())
                activeSession = id
                mutableState.value = UpdateState(UpdateStatus.Installing, release.versionName)
                session.commit(callback.intentSender)
            }
        } catch (error: Exception) {
            runCatching { installer.abandonSession(id) }
            clearSession()
            throw error
        }
    }

    internal fun installResult(intent: Intent, finished: () -> Unit) {
        scope.launch {
            try {
                lock.withLock {
                    val id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
                    if (id < 0 || id != prefs.getInt("session", -1)) return@withLock
                    val version = prefs.getString("versionName", null)
                    val versionCode = prefs.getInt("versionCode", 0)
                    val result = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
                    if (result == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                        confirmation = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)
                        if (confirmation != null) {
                            activeSession = id
                            mutableState.value = UpdateState(UpdateStatus.Confirm, version)
                            notice(versionCode, "Шинэчлэлийг суулгахыг баталгаажуулна уу.")
                            return@withLock
                        }
                        runCatching { installer.abandonSession(id) }
                    }

                    val declined = result == PackageInstaller.STATUS_FAILURE_ABORTED && confirmation != null
                    clearSession()
                    clearNotice()
                    if (result == PackageInstaller.STATUS_SUCCESS) {
                        File(app.cacheDir, "life-update.apk").delete()
                        mutableState.value = UpdateState(UpdateStatus.Current)
                    } else {
                        Log.w("LifeUpdates", "Android installer status: $result")
                        if (declined) prefs.edit().putInt("declined", versionCode).apply()
                        mutableState.value = UpdateState(
                            if (declined) UpdateStatus.Ready else UpdateStatus.Failed,
                            version,
                        )
                    }
                }
            } finally {
                finished()
            }
        }
    }

    private fun clearSession() {
        prefs.edit().remove("session").remove("versionCode").remove("versionName").apply()
        activeSession = -1
        confirmation = null
    }

    private fun notice(versionCode: Int, message: String) {
        if (notifiedVersion == versionCode) return
        val manager = app.getSystemService(NotificationManager::class.java)
        if (!manager.areNotificationsEnabled()) return
        manager.createNotificationChannel(NotificationChannel("app-updates", "Аппын шинэчлэл", NotificationManager.IMPORTANCE_DEFAULT))
        val open = Intent(app, MainActivity::class.java).putExtra("open", "settings")
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val pending = PendingIntent.getActivity(app, 8762, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        manager.notify(8762, NotificationCompat.Builder(app, "app-updates")
            .setSmallIcon(R.drawable.ic_stat_life)
            .setContentTitle("Life-ийн шинэ хувилбар")
            .setContentText(message)
            .setContentIntent(pending)
            .setAutoCancel(true)
            .build())
        notifiedVersion = versionCode
    }

    private fun clearNotice() {
        app.getSystemService(NotificationManager::class.java).cancel(8762)
        notifiedVersion = 0
    }
}

class UpdateInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val updates = (context.applicationContext as LifeApp).container.updates
        val result = goAsync()
        updates.installResult(intent, result::finish)
    }
}
