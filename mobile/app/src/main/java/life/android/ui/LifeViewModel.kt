package life.android.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import life.android.AppContainer
import life.android.data.DEFAULT_BASE_URL

class LifeViewModel(private val container: AppContainer) : ViewModel() {
    val state = container.repository.state
    val toast = container.repository.toast
    val refreshing = container.repository.refreshing
    val notifier = container.notifier
    val prefs get() = container.prefs
    val desktop = container.desktop
    fun refreshDesktop() { viewModelScope.launch { desktop.refresh() } }
    fun shutdownDesktop(id: String) { viewModelScope.launch { desktop.shutdown(id) } }
    fun cancelDesktop(deviceId: String, commandId: String) { viewModelScope.launch { desktop.cancel(deviceId, commandId) } }
    val fasting = container.fasting
    val fastingReminders = container.fastingReminders
    fun ensureFastingLoaded() { viewModelScope.launch { fasting.ensureLoaded() } }
    fun refreshFasting() { viewModelScope.launch { fasting.refresh() } }
    fun fastingAction(operation: kotlinx.serialization.json.JsonObject) { viewModelScope.launch { fasting.action(operation) } }
    fun fastingKeepDraft() { viewModelScope.launch { fasting.keepMyChanges() } }
    fun fastingCloud() { viewModelScope.launch { fasting.useCloud() } }
    fun fastingRecordedEnd() { viewModelScope.launch { fasting.applyRecordedEnd() } }
    val movies = container.movies
    fun refreshMovies() { viewModelScope.launch { movies.refresh() } }
    fun movieAction(operation: life.android.movies.MovieRequest) { viewModelScope.launch { movies.operation(operation) } }
    val korean = container.korean
    fun openKorean() = openTab("korean")
    fun refreshKorean() { viewModelScope.launch { korean.refresh() } }
    fun koreanAction(operation: life.android.korean.KoreanOperation) { viewModelScope.launch { korean.operation(operation) } }

    private val _tab = MutableStateFlow("home")
    val tab: StateFlow<String> = _tab.asStateFlow()
    private var lastUtilityTab = "korean"

    private val _dark = MutableStateFlow(container.prefs.darkTheme)
    val darkTheme: StateFlow<Boolean> = _dark.asStateFlow()

    fun unlock(secret: String) {
        viewModelScope.launch { container.repository.unlock(secret) }
    }

    fun refresh() = container.repository.refresh()

    fun onResume() {
        restoreFastingStatus()
        container.repository.onResume()
        if (_tab.value == "korean") refreshKorean()
        if (_tab.value == "movies") refreshMovies()
        if (desktop.state.value.loaded) refreshDesktop()
    }

    fun restoreFastingStatus() {
        if (container.secrets.hasSecret()) fasting.restoreStatus()
    }

    fun dismissToast() = container.repository.dismissToast()

    fun clearHighlights() = container.repository.clearHighlights()

    fun openTab(id: String) {
        if (id in listOf("korean", "fasting", "movies")) lastUtilityTab = id
        _tab.value = if (id == "utility") lastUtilityTab else id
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
    }

    fun setBillReminders(enabled: Boolean) {
        container.prefs.billRemindersEnabled = enabled
        if (container.secrets.hasSecret()) container.billReminders.reconcile(container.cache.load())
    }

    fun setBaseUrl(url: String) {
        val next = url.ifBlank { DEFAULT_BASE_URL }.trim().trimEnd('/')
        if (next != container.prefs.baseUrl) container.repository.clearSecret()
        container.prefs.baseUrl = next
    }

    fun useProduction() = setBaseUrl(DEFAULT_BASE_URL)

    fun clearSecret() = container.repository.clearSecret()

    val smsSecretSet: Boolean get() = container.secrets.hasSMSSecret()

    fun setSmsSubmit(enabled: Boolean) {
        container.prefs.smsSubmitEnabled = enabled
    }

    fun setSmsAllowedSenders(senders: String) {
        container.prefs.smsAllowedSenders = senders
    }

    fun saveSmsSecret(secret: String) {
        container.secrets.saveSmsSecret(secret)
    }

    fun clearSmsSecret() {
        container.secrets.clearSmsSecret()
    }
}
