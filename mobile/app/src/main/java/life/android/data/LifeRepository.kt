package life.android.data

import life.android.BuildConfig

import android.os.Handler
import android.os.Looper
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import life.android.notify.ExpenseNotifier
import life.android.notify.ListenService
import life.android.realtime.LifePusher
import life.android.realtime.DocumentSync
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import life.android.sms.SmsInbox
import life.android.sms.SmsSenderFilter
import life.android.work.RefreshWorker
import android.content.Context

class LifeRepository(
    private val appContext: Context,
    private val api: LifeApi,
    private val secrets: SecretStore,
    private val prefs: PrefsStore,
    private val cache: SnapshotCache,
    private val notifier: ExpenseNotifier,
    private val billReminders: life.android.notify.BillReminders,
    private val steamReminders: life.android.notify.SteamReminders,
    private val electricityReminders: life.android.notify.ElectricityReminders,
    private val smsSubmitter: SmsSubmitter,
    private val smsInbox: SmsInbox = SmsInbox(appContext),
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val onCredentialsCleared: () -> Unit = {},
    private val onCredentialsSaved: () -> Unit = {},
    private val onAuthorizationExpired: (String?) -> Unit = {},
    private val onDocumentRefresh: suspend (Set<String>?) -> Unit = {},
    private val onRelease: (Int?) -> Unit = {},
) {
    private val scope = CoroutineScope(SupervisorJob() + io)
    private val main = Handler(Looper.getMainLooper())

    private val _state = MutableStateFlow<LifeState>(LifeState.Booting)
    val state: StateFlow<LifeState> = _state.asStateFlow()

    private val _toast = MutableStateFlow<ExpenseToast?>(null)
    val toast: StateFlow<ExpenseToast?> = _toast.asStateFlow()

    private val _refreshing = MutableStateFlow(false)
    val refreshing: StateFlow<Boolean> = _refreshing.asStateFlow()

    private val refreshLock = Mutex()
    private val ingestLock = Any()
    private var knownIds: Set<String> = emptySet()
    private var knownSmsKeys: Set<String> = emptySet()
    @Volatile private var pusherConnected = false
    private var bootJob: Job? = null

    private val documentSync = DocumentSync(scope) { paths ->
        bootJob?.join()
        if (secrets.hasSecret()) {
            if (!BuildConfig.SECURITY_V2_ENCRYPTED_ONLY && (paths == null || paths.any { it in DocumentSync.SNAPSHOT_DOCUMENTS })) {
                refreshInternal(fromUser = false)
            }
            onDocumentRefresh(paths)
        }
    }

    private val pusher = LifePusher(
        authorize = { channel, socket ->
            val credential = secrets.mobileCredential()
            if (credential == null) {
                onAuthorizationExpired(null)
                throw IllegalStateException("Device authorization is unavailable")
            }
            try {
                api.authorizeRealtime(prefs.baseUrl, credential.secret, channel, socket)
            } catch (error: RealtimeAuthorizationFailure) {
                if (error.status == 401) onAuthorizationExpired(credential.secret)
                throw error
            }
        },
        onEvent = { raw -> if (!BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) scope.launch { handlePusher(raw) } },
        onRefreshBalance = { raw -> scope.launch { handleRefreshBalance(raw) } },
        onDocumentChanged = { raw ->
            runCatching {
                val event = LifeJson.parseToJsonElement(raw).jsonObject
                val path = event["pathname"]?.jsonPrimitive?.content ?: return@runCatching
                val operation = event["operationId"]?.jsonPrimitive?.content ?: return@runCatching
                documentSync.changed(path, operation)
            }
        },
        onSubscribed = { documentSync.reconnect() },
        releaseEvent = if (life.android.BuildConfig.FLAVOR == "play") "android-play-update-available" else "android-update-available",
        onRelease = onRelease.takeUnless { life.android.BuildConfig.DEBUG || life.android.BuildConfig.SECURITY_V2_ISOLATED },
        onState = { connected ->
            pusherConnected = connected
            val current = _state.value
            if (current is LifeState.Ready) {
                val live = liveStatus(current.snapshot)
                _state.value = current.copy(live = live)
                runCatching { notifier.updateListen(current.snapshot, live) }
            }
        },
        onError = { message ->
            val current = _state.value
            if (current is LifeState.Ready) {
                _state.value = current.copy(lastError = message, live = liveStatus(current.snapshot))
            }
        },
    )

    fun start() {
        // Retire WorkManager jobs left by earlier versions of the app.
        RefreshWorker.cancel(appContext)
        bootJob?.cancel()
        bootJob = scope.launch { boot() }
    }

    fun lockSecuritySession(stopListening: Boolean = true) {
        bootJob?.cancel()
        documentSync.cancel()
        pusher.disconnect()
        if (stopListening) ListenService.stop(appContext)
        billReminders.cancel()
        steamReminders.cancel()
        electricityReminders.cancel()
        synchronized(ingestLock) {
            _state.value = LifeState.NeedsSecret
            _toast.value = null
        }
    }

    private suspend fun boot() {
        try {
            if (!secrets.hasSecret()) {
                _state.value = LifeState.NeedsSecret
                return
            }
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                connectEncrypted()
                return
            }
            val cached = cache.load()
            if (cached != null) {
                billReminders.reconcile(cached)
                steamReminders.reconcile(cached.steamWishlist)
                electricityReminders.reconcile(cached.electricity)
                knownIds = cached.allExpenseIds()
                knownSmsKeys = cached.smsKeys()
                _state.value = LifeState.Ready(snapshot = cached, fromCache = true, live = liveStatus(cached))
                connectPusher(cached.realtime)
            } else {
                _state.value = LifeState.Loading(null)
            }
            // First setup needs a snapshot; subsequent starts use the cache.
            if (cached == null) refreshInternal(fromUser = false)
            startListeningIfEnabled()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (t: Throwable) {
            _state.value = LifeState.Failed(
                message = t.message?.takeIf { it.isNotBlank() } ?: "Эхлэх боломжгүй боллоо",
                cached = _state.value.snapshotOrNull(),
                unauthorized = false,
                serverDown = false,
            )
        }
    }

    suspend fun unlock(secret: String, baseUrl: String): Boolean {
        if (life.android.BuildConfig.SECURITY_V2) return false
        val trimmed = secret.trim()
        if (trimmed.isEmpty()) {
            _state.value = LifeState.UnlockFailed("Гар утасны нууцыг хавсаргана уу", wrongSecret = false)
            return false
        }
        _state.value = LifeState.Unlocking
        return try {
            val result = withContext(io) { api.fetch(baseUrl, trimmed) }
            when (result) {
                is ApiResult.Ok -> {
                    withContext(io) {
                        if (prefs.baseUrl != baseUrl || secrets.get()?.let { it != trimmed } == true) clearSecret()
                        secrets.save(trimmed)
                        check(secrets.get() == trimmed) { "Нууц түлхүүрийг хадгалж чадсангүй." }
                        prefs.baseUrl = baseUrl
                        ingest(result.snapshot, fromPusher = false, fromCache = false)
                        onCredentialsSaved()
                    }
                    startListeningIfEnabled()
                    true
                }
                is ApiResult.HttpError -> {
                    val wrong = result.unauthorized
                    val message = if (wrong) "Гэмт нууц" else result.message
                    _state.value = LifeState.UnlockFailed(message, wrongSecret = wrong)
                    false
                }
                is ApiResult.BadVersion -> {
                    _state.value = LifeState.UnlockFailed(
                        "Серверийн өгөгдлийн хувилбар ${result.version}. Life-ийн шинэчлэлтийг шалгана уу.",
                        wrongSecret = false,
                    )
                    false
                }
                is ApiResult.Network -> {
                    _state.value = LifeState.UnlockFailed(result.message, wrongSecret = false)
                    false
                }
            }
        } catch (t: Throwable) {
            _state.value = LifeState.UnlockFailed(
                t.message?.takeIf { it.isNotBlank() } ?: "Бээлийг нээхгүй байна",
                wrongSecret = false,
            )
            false
        }
    }

    fun refresh() {
        scope.launch { refreshInternal(fromUser = true) }
    }

    suspend fun refreshNow(): Boolean = refreshInternal(fromUser = false)

    private suspend fun connectEncrypted() {
        val credential = secrets.mobileCredential() ?: return
        try {
            val config = withContext(io) { api.encryptedRealtime(credential.secret) }
            if (secrets.mobileCredential()?.sessionId == credential.sessionId) {
                if (config != null) connectPusher(config) else pusher.disconnect()
            }
        } catch (error: RealtimeAuthorizationFailure) {
            if (error.status == 401) onAuthorizationExpired(credential.secret)
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { /* A manual vault read remains available. */ }
    }

    fun onResume() {
        scope.launch {
            // Boot seeds known expense IDs from disk before a foreground GET,
            // so reopening does not treat the entire history as new expenses.
            val startupInProgress = bootJob?.isCompleted == false
            bootJob?.join()
            if (!secrets.hasSecret()) return@launch
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                if (!startupInProgress) connectEncrypted()
                documentSync.reconnect()
                return@launch
            }
            // A first launch without a cache already fetched during boot.
            if (startupInProgress && (_state.value as? LifeState.Ready)?.fromCache == false) return@launch
            val snapshot = _state.value.snapshotOrNull() ?: cache.load()
            billReminders.reconcile(snapshot)
            steamReminders.reconcile(snapshot?.steamWishlist)
            electricityReminders.reconcile(snapshot?.electricity)
            // Share one recovery pass with a simultaneous Pusher re-subscription.
            documentSync.reconnect()
        }
    }

    fun reconnectRealtime() {
        if (secrets.hasSecret()) pusher.retryOnNetworkAvailable()
    }

    fun ensureRealtime() {
        val snapshot = _state.value.snapshotOrNull() ?: return
        connectPusher(snapshot.realtime)
    }

    fun clearSecret() {
        onCredentialsCleared()
        prefs.smsSubmitEnabled = false
        prefs.smsBalanceEnabled = false
        prefs.lastSmsSubmission = 0L
        secrets.clearSmsSecret()
        billReminders.clear()
        steamReminders.clear()
        electricityReminders.cancel()
        RefreshWorker.cancel(appContext)
        secrets.clear()
        cache.clear()
        knownIds = emptySet()
        knownSmsKeys = emptySet()
        pusher.disconnect()
        documentSync.cancel()
        ListenService.stop(appContext)
        _state.value = LifeState.NeedsSecret
        _toast.value = null
    }

    fun dismissToast() {
        _toast.value = null
    }

    fun clearHighlights() {
        val current = _state.value
        if (current is LifeState.Ready && current.highlightedIds.isNotEmpty()) {
            _state.value = current.copy(highlightedIds = emptySet())
        }
    }

    fun setKeepListening(enabled: Boolean) {
        prefs.keepListening = enabled
        if ((BuildConfig.SECURITY_V2 || enabled) && secrets.hasSecret()) {
            ListenService.start(appContext)
        } else {
            ListenService.stop(appContext)
        }
    }

    private suspend fun refreshInternal(fromUser: Boolean): Boolean = refreshLock.withLock {
        if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
            documentSync.reconnect()
            return@withLock false
        }
        fetchSnapshot(fromUser)
    }

    private suspend fun fetchSnapshot(fromUser: Boolean): Boolean {
        val secret = secrets.get() ?: run {
            _state.value = LifeState.NeedsSecret
            return false
        }
        if (fromUser) _refreshing.value = true
        val previous = _state.value
        if (previous is LifeState.Failed && previous.cached == null) {
            _state.value = LifeState.Loading(null)
        }
        val baseUrl = prefs.baseUrl
        val result = withContext(io) { api.fetch(baseUrl, secret) }
        _refreshing.value = false
        if (secrets.get() != secret || prefs.baseUrl != baseUrl) return false
        return when (result) {
            is ApiResult.Ok -> {
                ingest(result.snapshot, fromPusher = false, fromCache = false)
                true
            }
            is ApiResult.HttpError -> {
                if (result.unauthorized) {
                    if (life.android.BuildConfig.SECURITY_V2) {
                        onAuthorizationExpired(secret)
                        return false
                    }
                    onCredentialsCleared()
                    billReminders.cancel()
                    steamReminders.cancel()
                    electricityReminders.cancel()
                    _state.value = LifeState.UnlockFailed("Гэмт нууц", wrongSecret = true)
                    false
                } else {
                    val cached = _state.value.snapshotOrNull()
                    if (cached != null) {
                        _state.value = LifeState.Ready(
                            snapshot = cached,
                            fromCache = true,
                            live = liveStatus(cached),
                            lastError = result.message,
                        )
                    } else {
                        _state.value = LifeState.Failed(
                            message = result.message,
                            cached = null,
                            unauthorized = false,
                            serverDown = result.serverDown,
                        )
                    }
                    false
                }
            }
            is ApiResult.BadVersion -> {
                _state.value = LifeState.Failed(
                    message = "дэмжлэггүй snapshot хувилбар ${result.version}",
                    cached = _state.value.snapshotOrNull(),
                    unauthorized = false,
                    serverDown = false,
                )
                false
            }
            is ApiResult.Network -> {
                val cached = _state.value.snapshotOrNull()
                if (cached != null) {
                    _state.value = LifeState.Ready(
                        snapshot = cached,
                        fromCache = true,
                        live = LiveStatus.Offline,
                        lastError = result.message,
                    )
                } else {
                    _state.value = LifeState.Failed(
                        message = result.message,
                        cached = null,
                        unauthorized = false,
                        serverDown = false,
                    )
                }
                false
            }
        }
    }

    private fun ingest(incoming: MobileSnapshot, fromPusher: Boolean, fromCache: Boolean) {
        // Pusher and a refresh can land together. Merging both from the same
        // previous snapshot dropped one copy and posted two notifications.
        val applied = synchronized(ingestLock) {
            if (life.android.BuildConfig.SECURITY_V2 && !secrets.hasSecret()) return
            val previousSnap = _state.value.snapshotOrNull()
            val merged = if (fromPusher) {
                SnapshotMerge.mergeRealtime(previousSnap, incoming)
            } else {
                SnapshotMerge.mergeFullGet(previousSnap, incoming)
            }
            val newIds = SnapshotMerge.newExpenseIds(knownIds, merged, knownSmsKeys)
            knownIds = knownIds + merged.allExpenseIds()
            knownSmsKeys = knownSmsKeys + merged.smsKeys()
            cache.save(merged)
            val live = liveStatus(merged)
            _state.value = LifeState.Ready(
                snapshot = merged,
                fromCache = fromCache,
                live = live,
                lastError = null,
                highlightedIds = if (fromPusher) newIds.toSet() else emptySet(),
            )
            Applied(merged, live, newIds)
        }
        val merged = applied.snapshot
        billReminders.reconcile(merged)
        if (!fromPusher) {
            steamReminders.reconcile(merged.steamWishlist)
            electricityReminders.reconcile(merged.electricity)
        }
        connectPusher(merged.realtime)
        runCatching { notifier.updateListen(merged, applied.live) }
        if (applied.newIds.isNotEmpty()) {
            val rows = applied.newIds.mapNotNull { merged.expenseById(it) }
            if (rows.isNotEmpty()) {
                val first = rows.first()
                if (prefs.notificationsEnabled) {
                    _toast.value = ExpenseToast(first, merged.spend.categories.findCategory(first.category))
                }
            }
        }
    }

    private data class Applied(
        val snapshot: MobileSnapshot,
        val live: LiveStatus,
        val newIds: List<String>,
    )

    private suspend fun handlePusher(raw: String) {
        if (life.android.BuildConfig.SECURITY_V2 && !secrets.hasSecret()) return
        try {
            val snapshot = api.decodePusher(raw)
            ingest(snapshot, fromPusher = true, fromCache = false)
        } catch (_: BadSnapshotVersion) {
            // fail visibly on next GET; ignore this event
        } catch (_: Exception) {
            // ignore malformed payload
        }
    }

    private suspend fun handleRefreshBalance(raw: String) {
        if (!prefs.smsBalanceEnabled || prefs.protectBankSms) return
        val credential = secrets.mobileCredential() ?: return
        val baseUrl = prefs.baseUrl
        val requested = runCatching {
            LifeJson.decodeFromString(RefreshBalanceEvent.serializer(), raw)
        }.getOrNull()
        val sender = requested?.sender?.trim().orEmpty().ifEmpty {
            _state.value.snapshotOrNull()?.spend?.settings?.smsSender.orEmpty()
        }
        if (!smsInbox.hasReadPermission()) {
            markRefreshError("Гар утас тэнцлийг сэргээх боломжтой болохын тулд SMS уншихыг зөвшөөрнө")
            return
        }
        val payload = withContext(io) { smsInbox.latestMatching(sender, prefs.smsAllowedSenders) }
        if (payload == null) {
            markRefreshError(
                "зөвшөөрөгдсөн илгээгчийн SMS-тэй нийцээгүй. Тодорхойлолт → Банк SMS реле → зөвшөөрөгдсөн илгээгчид шалгана уу.",
            )
            return
        }
        val result = withContext(io) {
            // The list may have changed while the inbox or credentials were read.
            if (prefs.smsBalanceEnabled && !prefs.protectBankSms && baseUrl == prefs.baseUrl && smsInbox.hasReadPermission() &&
                credential.sessionId == secrets.mobileCredential()?.sessionId &&
                SmsSenderFilter.isAllowed(payload.sender, prefs.smsAllowedSenders)) {
                smsSubmitter.submitAsMobile(baseUrl, credential.secret, payload)
            } else null
        }
        if (baseUrl != prefs.baseUrl || credential.sessionId != secrets.mobileCredential()?.sessionId) return
        when (result) {
            null -> markRefreshError("SMS илгээгчийг энэ утсанд зөвшөөрөөгүй байна")
            is SmsSubmitter.Result.Accepted -> refreshInternal(fromUser = false)
            is SmsSubmitter.Result.Rejected -> markRefreshError(result.message)
            is SmsSubmitter.Result.Network -> markRefreshError(result.message)
        }
    }

    private fun markRefreshError(message: String) {
        val current = _state.value
        if (current is LifeState.Ready) {
            _state.value = current.copy(lastError = message, live = liveStatus(current.snapshot))
        }
    }

    private fun connectPusher(config: RealtimeConfig) {
        try {
            pusher.connect(config)
            if (!config.enabled) {
                pusherConnected = false
            }
        } catch (_: Throwable) {
            pusherConnected = false
        }
    }

    private fun startListeningIfEnabled() {
        if (BuildConfig.SECURITY_V2) return // Activity and boot receiver own foreground-service starts.
        if (!secrets.hasSecret()) return
        if (!prefs.keepListening) return
        main.post { ListenService.start(appContext) }
    }

    private fun liveStatus(snapshot: MobileSnapshot): LiveStatus = when {
        pusherConnected && snapshot.realtime.enabled -> LiveStatus.Live
        snapshot.realtime.enabled -> LiveStatus.Connecting
        else -> LiveStatus.Manual
    }

    fun shutdown() {
        pusher.disconnect()
        documentSync.cancel()
    }
}
