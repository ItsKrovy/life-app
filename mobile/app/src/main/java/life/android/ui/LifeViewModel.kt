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
    private val _emailPending = MutableStateFlow(false)
    val emailPending: StateFlow<Boolean> = _emailPending.asStateFlow()
    private val _emailMessage = MutableStateFlow("")
    val emailMessage: StateFlow<String> = _emailMessage.asStateFlow()
    val emailHasRequest: Boolean get() = container.prefs.financeEmailRequest != null

    fun emailOverview() {
        if (_emailPending.value) return
        _emailPending.value = true
        viewModelScope.launch {
            try {
                val secret = container.secrets.get() ?: throw IllegalStateException("Sign in with your mobile secret first")
                val requestId = container.prefs.financeEmailRequest ?: java.util.UUID.randomUUID().toString().also {
                    container.prefs.financeEmailRequest = it
                }
                val reportId = container.prefs.financeEmailReportId
                _emailMessage.value = "Preparing your overview…"
                val report = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    life.android.data.FinanceReportApi().request(container.prefs.baseUrl, secret, requestId, reportId).getOrThrow()
                }
                container.prefs.financeEmailReportId = report.id
                _emailMessage.value = when (report.deliveryStatus) {
                    "accepted", "delivered" -> {
                        container.prefs.financeEmailRequest = null
                        container.prefs.financeEmailReportId = null
                        if (report.deliveryStatus == "delivered") "Overview delivered to your email." else "Overview accepted for email delivery."
                    }
                    "bounced", "failed" -> "The saved report needs a delivery check before another send."
                    else -> if (report.lastError == "provider_reconciliation_required") "The saved report needs a provider delivery check." else "Request saved. Retry to resume the same report; daily recovery will also retry."
                }
            } catch (error: Exception) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                _emailMessage.value = error.message ?: "Request interrupted. Retry safely with the same request."
            } finally { _emailPending.value = false }
        }
    }
    val state = container.repository.state
    val toast = container.repository.toast
    val refreshing = container.repository.refreshing
    val notifier = container.notifier
    val quickCommands = container.quickCommands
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
    private val _inboxMessage = MutableStateFlow<String?>(null)
    val inboxMessage = _inboxMessage.asStateFlow()
    private val _openSteamWishlist = MutableStateFlow(false)
    val openSteamWishlist = _openSteamWishlist.asStateFlow()
    private var lastUtilityTab = "korean"

    private val _dark = MutableStateFlow(container.prefs.darkTheme)
    val darkTheme: StateFlow<Boolean> = _dark.asStateFlow()

    fun unlock(secret: String) {
        viewModelScope.launch { container.repository.unlock(secret) }
    }

    fun refresh() = container.repository.refresh()

    val updates = container.updates

    fun onResume() {
        updates.check()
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

    fun openLifeInbox(messageId: String? = null) {
        _inboxMessage.value = messageId
        openTab("life-inbox")
    }

    fun setInboxMessageRead(messageId: String, read: Boolean) {
        viewModelScope.launch { quickCommands.setRead(messageId, read) }
    }

    fun showSteamWishlist() {
        _openSteamWishlist.value = true
        openTab("spend")
    }

    fun steamWishlistOpened() { _openSteamWishlist.value = false }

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
