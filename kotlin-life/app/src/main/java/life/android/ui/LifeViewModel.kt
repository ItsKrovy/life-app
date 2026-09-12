package life.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import life.android.AppContainer
import life.android.data.DEFAULT_BASE_URL
import life.android.data.LOCAL_EMULATOR_URL
import life.android.work.RefreshWorker

class LifeViewModel(private val container: AppContainer) : ViewModel() {
    val state = container.repository.state
    val toast = container.repository.toast
    val refreshing = container.repository.refreshing
    val notifier = container.notifier
    val prefs get() = container.prefs

    private val _tab = MutableStateFlow("home")
    val tab: StateFlow<String> = _tab.asStateFlow()

    private val _dark = MutableStateFlow(container.prefs.darkTheme)
    val darkTheme: StateFlow<Boolean> = _dark.asStateFlow()

    fun unlock(secret: String) {
        viewModelScope.launch { container.repository.unlock(secret) }
    }

    fun refresh() = container.repository.refresh()

    fun onResume() = container.repository.onResume()

    fun dismissToast() = container.repository.dismissToast()

    fun clearHighlights() = container.repository.clearHighlights()

    fun openTab(id: String) {
        _tab.value = id
    }

    fun setDark(enabled: Boolean) {
        container.prefs.darkTheme = enabled
        _dark.value = enabled
    }

    fun setNotifications(enabled: Boolean) {
        container.prefs.notificationsEnabled = enabled
    }

    fun setKeepListening(enabled: Boolean) {
        container.repository.setKeepListening(enabled)
        if (enabled) RefreshWorker.schedule(container.app) else RefreshWorker.cancel(container.app)
    }

    fun setBaseUrl(url: String) {
        container.prefs.baseUrl = url.ifBlank { DEFAULT_BASE_URL }
    }

    fun useProduction() = setBaseUrl(DEFAULT_BASE_URL)

    fun useEmulator() = setBaseUrl(LOCAL_EMULATOR_URL)

    fun clearSecret() = container.repository.clearSecret()

    val smsSecretSet: Boolean get() = container.secrets.hasSMSSecret()

    fun setSmsSubmit(enabled: Boolean) {
        container.prefs.smsSubmitEnabled = enabled
    }

    fun saveSmsSecret(secret: String) {
        container.secrets.saveSmsSecret(secret)
    }

    fun clearSmsSecret() {
        container.secrets.clearSmsSecret()
    }
}
