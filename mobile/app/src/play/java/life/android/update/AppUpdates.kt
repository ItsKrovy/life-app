package life.android.update

import android.app.Activity
import android.content.Context
import android.os.SystemClock
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.IntentSenderRequest
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import life.android.BuildConfig

internal enum class PlayUpdateStatus {
    Idle, Checking, Current, Available, Downloading, Downloaded, Installing, Declined, Unavailable,
}

internal data class PlayUpdateState(val status: PlayUpdateStatus = PlayUpdateStatus.Idle, val code: Int = 0)

class AppUpdates(app: Context) {
    private val manager = AppUpdateManagerFactory.create(app)
    private val prefs = app.getSharedPreferences("play-updates", Context.MODE_PRIVATE)
    private val mutable = MutableStateFlow(PlayUpdateState())
    internal val state = mutable.asStateFlow()
    private val options = AppUpdateOptions.newBuilder(AppUpdateType.FLEXIBLE).build()
    private var checkedAt = -CHECK_INTERVAL
    private var promptedCode = 0
    private var automaticallyPromptedCode = 0
    private var announcedCode = BuildConfig.VERSION_CODE
    private val listener = InstallStateUpdatedListener { update ->
        val status = when (update.installStatus()) {
            InstallStatus.PENDING, InstallStatus.DOWNLOADING -> PlayUpdateStatus.Downloading
            InstallStatus.DOWNLOADED -> PlayUpdateStatus.Downloaded
            InstallStatus.INSTALLING -> PlayUpdateStatus.Installing
            InstallStatus.FAILED, InstallStatus.CANCELED -> PlayUpdateStatus.Unavailable
            else -> return@InstallStateUpdatedListener
        }
        applyState(mutable.value.copy(status = status))
    }

    init {
        // Keep receiving progress while this application process is in the background.
        manager.registerListener(listener)
    }

    fun check() {
        if (life.android.BuildConfig.SECURITY_V2_ISOLATED) return
        val now = SystemClock.elapsedRealtime()
        if (now - checkedAt >= CHECK_INTERVAL) query()
    }

    fun onRelease(versionCode: Int?) {
        if (versionCode == null) {
            check()
        } else if (versionCode > announcedCode && query()) {
            announcedCode = versionCode
        }
    }

    fun foregroundChanged(visible: Boolean) {
        if (visible && mutable.value.status == PlayUpdateStatus.Downloading) query()
    }

    internal fun query(): Boolean {
        val status = mutable.value.status
        if (status == PlayUpdateStatus.Checking || status == PlayUpdateStatus.Installing || promptedCode != 0) return false
        checkedAt = SystemClock.elapsedRealtime()
        mutable.value = mutable.value.copy(status = PlayUpdateStatus.Checking)
        manager.appUpdateInfo
            .addOnSuccessListener { applyState(describe(it)) }
            .addOnFailureListener { mutable.value = PlayUpdateState(PlayUpdateStatus.Unavailable) }
        return true
    }

    internal fun download(
        launcher: ActivityResultLauncher<IntentSenderRequest>,
        automatic: Boolean = false,
        canLaunch: () -> Boolean = { true },
    ) {
        val current = mutable.value
        if (current.status == PlayUpdateStatus.Checking || promptedCode != 0) return
        if (automatic && (current.status != PlayUpdateStatus.Available || automaticallyPromptedCode == current.code)) return
        mutable.value = mutable.value.copy(status = PlayUpdateStatus.Checking)
        manager.appUpdateInfo.addOnSuccessListener { info ->
            val update = describe(info)
            applyState(update)
            if (canLaunch() && (update.status == PlayUpdateStatus.Available || !automatic && update.status == PlayUpdateStatus.Declined)) {
                if (automatic) automaticallyPromptedCode = update.code
                promptedCode = update.code
                val started = runCatching { manager.startUpdateFlowForResult(info, launcher, options) }.getOrDefault(false)
                if (!started) {
                    promptedCode = 0
                    mutable.value = update.copy(status = PlayUpdateStatus.Unavailable)
                }
            }
        }.addOnFailureListener { mutable.value = PlayUpdateState(PlayUpdateStatus.Unavailable) }
    }

    internal fun updateResult(resultCode: Int) {
        val code = promptedCode.takeIf { it > 0 } ?: mutable.value.code
        promptedCode = 0
        if (resultCode == Activity.RESULT_CANCELED && code > 0) {
            prefs.edit().putInt("declined_version", code).apply()
        }
        query()
    }

    internal fun complete() {
        if (mutable.value.status != PlayUpdateStatus.Downloaded) return
        mutable.value = mutable.value.copy(status = PlayUpdateStatus.Installing)
        manager.completeUpdate().addOnFailureListener {
            mutable.value = mutable.value.copy(status = PlayUpdateStatus.Downloaded)
        }
    }

    private fun applyState(update: PlayUpdateState) {
        if (update.status == PlayUpdateStatus.Downloaded && mutable.value.status == PlayUpdateStatus.Installing) return
        mutable.value = update
        if (update.status == PlayUpdateStatus.Downloaded) complete()
    }

    private fun describe(info: AppUpdateInfo): PlayUpdateState {
        val code = info.availableVersionCode()
        val status = when (info.installStatus()) {
            InstallStatus.DOWNLOADED -> PlayUpdateStatus.Downloaded
            InstallStatus.PENDING, InstallStatus.DOWNLOADING -> PlayUpdateStatus.Downloading
            InstallStatus.INSTALLING -> PlayUpdateStatus.Installing
            else -> when {
                info.updateAvailability() == UpdateAvailability.UPDATE_NOT_AVAILABLE -> PlayUpdateStatus.Current
                info.updateAvailability() != UpdateAvailability.UPDATE_AVAILABLE || !info.isUpdateTypeAllowed(options) ->
                    PlayUpdateStatus.Unavailable
                prefs.getInt("declined_version", 0) == code -> PlayUpdateStatus.Declined
                else -> PlayUpdateStatus.Available
            }
        }
        return PlayUpdateState(status, code)
    }

    private companion object {
        const val CHECK_INTERVAL = 60_000L
    }
}
