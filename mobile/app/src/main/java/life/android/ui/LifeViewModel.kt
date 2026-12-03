package life.android.ui

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.withContext
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import life.android.AppContainer
import life.android.BuildConfig
import life.android.data.DEFAULT_BASE_URL
import life.android.data.LifeState
import life.android.data.OnboardingState
import life.android.data.SmsSubmitter.CredentialStatus
import life.android.notify.ListenService
import life.android.ui.setup.FeatureAccess
import life.android.data.SetupStep
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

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
    internal val dashboardRunning = ListenService.running
    private val _onboarding = MutableStateFlow(container.prefs.onboarding)
    internal val onboarding = _onboarding.asStateFlow()
    private val _access = MutableStateFlow(FeatureAccess.read(container.app))
    internal val access = _access.asStateFlow()
    private val _configurationRevision = MutableStateFlow(0)
    internal val configurationRevision = _configurationRevision.asStateFlow()
    private val _smsCredential = MutableStateFlow(CredentialStatus.Unchecked)
    internal val smsCredential = _smsCredential.asStateFlow()
    private val _authError = MutableStateFlow<String?>(null)
    internal val authError = _authError.asStateFlow()
    private var smsCheck: Job? = null
    private var login: Job? = null

    internal fun reviewSetup() = updateOnboarding(OnboardingState())

    internal fun previousSetupStep() = updateOnboarding(_onboarding.value.back())

    internal fun continueSetup(skip: Boolean) {
        if (skip) when (_onboarding.value.step) {
            SetupStep.SMS -> {
                setSmsSubmit(false)
                setSmsBalance(false)
            }
            SetupStep.NOTIFICATIONS -> {
                setNotifications(false)
                setKeepListening(false)
                setBillReminders(false)
                quickCommands.setSystemNotifications(false)
            }
            SetupStep.COMMANDS -> quickCommands.setEnabled(false)
            else -> Unit
        }
        val next = _onboarding.value.next(skip)
        if (next.step == null) openTab("home")
        updateOnboarding(next)
    }

    private fun updateOnboarding(value: OnboardingState) {
        prefs.onboarding = value
        _onboarding.value = value
    }

    internal fun refreshPermissions() {
        _access.value = FeatureAccess.read(container.app)
        if (!container.secrets.hasSecret()) return
        if (prefs.keepListening && access.value.dashboard) {
            if (!dashboardRunning.value) ListenService.start(container.app)
            container.notifier.updateListen(container.cache.load(), null)
        } else if (dashboardRunning.value) {
            ListenService.stop(container.app)
        }
        container.billReminders.reconcile(container.cache.load())
        restoreFastingStatus()
        configurationChanged()
    }

    internal fun recordPermissionResults(results: Map<String, Boolean>) {
        results.forEach(prefs::recordPermission)
        refreshPermissions()
    }

    internal fun verifySms() {
        smsCheck?.cancel()
        val secret = container.secrets.getSmsSecret()
        if (secret == null || !container.secrets.hasSecret() || !prefs.smsSubmitEnabled) {
            _smsCredential.value = CredentialStatus.Unchecked
            return
        }
        val base = prefs.baseUrl
        smsCheck = viewModelScope.launch {
            _smsCredential.value = CredentialStatus.Checking
            val result = withContext(Dispatchers.IO) { container.smsSubmitter.checkCredential(base, secret) }
            if (base == prefs.baseUrl && secret == container.secrets.getSmsSecret()) {
                _smsCredential.value = result
            }
        }
    }

    private fun configurationChanged() { _configurationRevision.value++ }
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

    fun unlock(secret: String, server: String) {
        if (login?.isActive == true) return
        val url = checkedServer(server) ?: return
        login = viewModelScope.launch {
            if (container.repository.unlock(secret, url)) {
                refreshPermissions()
                verifySms()
            }
        }
    }

    fun refresh() {
        container.repository.refresh()
        verifySms()
    }

    val updates = container.updates

    fun onResume() {
        updates.check()
        // Delay foreground work until the stored session has a usable snapshot.
        if (state.value is LifeState.Ready) {
            refreshPermissions()
            verifySms()
        } else {
            _access.value = FeatureAccess.read(container.app)
        }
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
        configurationChanged()
    }

    fun setKeepListening(enabled: Boolean) {
        container.repository.setKeepListening(enabled)
        configurationChanged()
    }

    fun setBillReminders(enabled: Boolean) {
        container.prefs.billRemindersEnabled = enabled
        if (container.secrets.hasSecret()) container.billReminders.reconcile(container.cache.load())
        configurationChanged()
    }

    fun setBaseUrl(url: String) {
        val next = checkedServer(url) ?: return
        if (next != container.prefs.baseUrl) clearSecret()
        container.prefs.baseUrl = next
        configurationChanged()
        if (container.secrets.hasSecret()) refresh()
    }

    private fun checkedServer(raw: String): String? {
        val url = raw.trim().ifBlank { DEFAULT_BASE_URL }.toHttpUrlOrNull()
        if (url == null || (!url.isHttps && !BuildConfig.DEBUG) || url.username.isNotEmpty() ||
            url.password.isNotEmpty() || url.query != null || url.fragment != null) {
            _authError.value = "Серверийн HTTPS хаягийг шалгана уу."
            return null
        }
        _authError.value = null
        return url.toString().trimEnd('/')
    }

    fun clearSecret() {
        smsCheck?.cancel()
        _smsCredential.value = CredentialStatus.Unchecked
        container.repository.clearSecret()
        configurationChanged()
        openTab("home")
    }

    val smsSecretSet: Boolean get() = container.secrets.hasSMSSecret()

    fun setSmsSubmit(enabled: Boolean) {
        container.prefs.smsSubmitEnabled = enabled
        configurationChanged()
        verifySms()
    }

    fun setSmsAllowedSenders(senders: String) {
        container.prefs.smsAllowedSenders = senders
        configurationChanged()
    }

    internal fun setSmsBalance(enabled: Boolean) {
        prefs.smsBalanceEnabled = enabled
        configurationChanged()
    }

    fun saveSmsSecret(secret: String) {
        if (container.secrets.getSmsSecret() != secret.trim()) prefs.lastSmsSubmission = 0
        container.secrets.saveSmsSecret(secret)
        configurationChanged()
        verifySms()
    }

    fun clearSmsSecret() {
        container.secrets.clearSmsSecret()
        prefs.lastSmsSubmission = 0
        configurationChanged()
        verifySms()
    }
}
