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
    private val listener = InstallStateUpdatedListener { update ->
        val status = when (update.installStatus()) {
            InstallStatus.PENDING, InstallStatus.DOWNLOADING -> PlayUpdateStatus.Downloading
            InstallStatus.DOWNLOADED -> PlayUpdateStatus.Downloaded
            InstallStatus.INSTALLING -> PlayUpdateStatus.Installing
            InstallStatus.FAILED, InstallStatus.CANCELED -> PlayUpdateStatus.Unavailable
            else -> return@InstallStateUpdatedListener
        }
        mutable.value = mutable.value.copy(status = status)
    }

    fun check() {
        val now = SystemClock.elapsedRealtime()
        if (now - checkedAt >= CHECK_INTERVAL) query()
    }

    @Suppress("UNUSED_PARAMETER")
    fun onRelease(versionCode: Int?) = Unit

    fun foregroundChanged(visible: Boolean) {
        if (visible) manager.registerListener(listener) else manager.unregisterListener(listener)
        // Recover a download that finished while the activity was stopped.
        if (visible && mutable.value.status == PlayUpdateStatus.Downloading) query()
    }

    internal fun query() {
        if (mutable.value.status == PlayUpdateStatus.Checking) return
        checkedAt = SystemClock.elapsedRealtime()
        mutable.value = mutable.value.copy(status = PlayUpdateStatus.Checking)
        manager.appUpdateInfo
            .addOnSuccessListener { mutable.value = describe(it) }
            .addOnFailureListener { mutable.value = PlayUpdateState(PlayUpdateStatus.Unavailable) }
    }

    internal fun download(launcher: ActivityResultLauncher<IntentSenderRequest>) {
        if (mutable.value.status == PlayUpdateStatus.Checking || promptedCode != 0) return
        mutable.value = mutable.value.copy(status = PlayUpdateStatus.Checking)
        manager.appUpdateInfo.addOnSuccessListener { info ->
            val update = describe(info)
            mutable.value = update
            if (update.status in listOf(PlayUpdateStatus.Available, PlayUpdateStatus.Declined)) {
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
        const val CHECK_INTERVAL = 30 * 60_000L
    }
}
