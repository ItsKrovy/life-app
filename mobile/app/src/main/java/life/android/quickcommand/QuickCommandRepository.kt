package life.android.quickcommand

import android.content.Context
import android.net.ConnectivityManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import life.android.data.LifeJson
import life.android.data.PrefsStore
import life.android.data.SecretStore
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit

class QuickCommandRepository(
    context: Context,
    private val secrets: SecretStore,
    private val prefs: PrefsStore,
    private val onDashboardChanged: () -> Unit,
    private val onCommandCompleted: suspend () -> Unit,
) {
    private val app = context.applicationContext
    private val api = QuickCommandApi()
    private val notifications = SystemMessageNotifier(app)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val lock = Any()
    private val sending = Mutex()
    private val refreshing = Mutex()
    private val inbox = Mutex()
    private var account: CommandAccount? = null
    private var disk: QuickCommandDisk? = null
    private var suspended = false
    private var pageCount = 1
    private var feedback: Pair<String, Instant>? = null
    private val _state = MutableStateFlow(preferences())
    val state = _state.asStateFlow()

    internal fun start() {
        scope.launch {
            val current = synchronized(lock) { accountLocked() } ?: return@launch
            if (synchronized(lock) { disk?.queue.orEmpty().any { it.pending } }) {
                QuickCommandWorker.schedule(app, current.sessionId, append = false)
            }
            refresh()
        }
    }

    internal fun credentialsSaved() {
        synchronized(lock) { suspended = false }
        start()
    }

    internal fun credentialsCleared(preservePending: Boolean = false) {
        synchronized(lock) {
            suspended = true
            if (!preservePending) secrets.mobileCredential()?.let { secrets.invalidateQuickCommands(it.sessionId) }
            account = null
            disk = null
            feedback = null
            pageCount = 1
            api.cancelCalls()
            QuickCommandWorker.cancel(app)
            notifications.clear()
            _state.value = preferences()
        }
    }

    fun setEnabled(value: Boolean) {
        synchronized(lock) {
            if (prefs.quickCommandsEnabled == value) return
            prefs.quickCommandsEnabled = value
            if (accountLocked() != null) {
                val stored = checkNotNull(disk)
                val queue = if (value) stored.queue else stored.queue.map { entry ->
                    if (entry.actionMessageId == null && entry.pending) entry.copy(
                        history = entry.history.copy(status = "failed", message = "Шуурхай команд унтраалттай."),
                    ) else entry
                }
                persistLocked(stored.copy(replyToken = operationId(), queue = queue))
            }
            feedback = null
            publishLocked()
        }
        onDashboardChanged()
    }

    fun setAllowLocked(value: Boolean) {
        synchronized(lock) {
            prefs.quickCommandsOnLockScreen = value
            publishLocked()
        }
        onDashboardChanged()
    }

    fun setSystemNotifications(value: Boolean) {
        synchronized(lock) {
            prefs.systemMessageNotifications = value
            if (!value) notifications.clear()
            publishLocked()
        }
    }

    internal fun dashboardReplyToken(): String? = synchronized(lock) {
        if (!prefs.quickCommandsEnabled || accountLocked() == null || disk?.catalog == null) null else disk?.replyToken
    }

    internal fun dashboardFeedback(): String? = synchronized(lock) {
        feedback?.takeIf { Instant.now() < it.second }?.first
            ?: disk?.queue?.takeIf { queue -> queue.any { it.pending } }?.let { queuedFeedback() }
    }

    internal fun rejectLockedReply(token: String) {
        synchronized(lock) {
            if (accountLocked() == null || !prefs.quickCommandsEnabled || disk?.replyToken != token) return
            disk?.let { persistLocked(it.copy(replyToken = operationId())) }
            feedbackLocked("Команд илгээхдээ утасны түгжээг тайлна уу.")
        }
        onDashboardChanged()
    }

    internal fun receiveReply(token: String, raw: CharSequence?, submittedAt: Instant, timezone: String) {
        val session = synchronized(lock) {
            val current = accountLocked() ?: return
            val stored = checkNotNull(disk)
            if (!prefs.quickCommandsEnabled || stored.replyToken != token) return
            val text = raw?.let { sanitizeReply(it, listOfNotNull(current.secret, secrets.getSmsSecret())) }
            val retired = text != null && retiredCommand.containsMatchIn(text)
            val entry = text?.takeUnless { retired }?.let { newCommand(it, "android-notification", submittedAt = submittedAt, timezone = timezone) }
            val full = stored.queue.count { it.pending } >= MAX_PENDING
            val next = if (entry == null || full) stored.queue else stored.queue + entry
            val saved = persistLocked(stored.copy(replyToken = operationId(), queue = next))
            feedbackLocked(when {
                !saved -> "Командыг утсанд хадгалж чадсангүй."
                retired -> RETIRED_COMMAND_MESSAGE
                entry == null -> "Командын бичвэрийг шалгана уу."
                full -> "Хүлээгдэж буй командын дараалал дүүрсэн байна."
                else -> queuedFeedback()
            })
            current.sessionId.takeIf { saved && entry != null && !full }
        }
        onDashboardChanged()
        if (session != null) QuickCommandWorker.schedule(app, session, append = true, await = true)
    }

    fun retry(operationId: String): Boolean {
        val session = synchronized(lock) {
            val current = accountLocked() ?: return false
            val stored = checkNotNull(disk)
            val command = stored.queue.find { it.history.operationId == operationId } ?: return false
            if (!command.history.retryable || command.history.status != "failed" ||
                (command.actionMessageId == null && !prefs.quickCommandsEnabled) ||
                !command.history.recentAsOf(Instant.now().minus(30, ChronoUnit.DAYS)) ||
                stored.queue.count { it.pending } >= MAX_PENDING) return false
            val retry = command.copy(attempts = 0, history = command.history.copy(
                status = "pending", message = null, retryable = false,
            ))
            if (!replaceLocked(retry)) return false
            feedbackLocked(queuedFeedback())
            current.sessionId
        }
        onDashboardChanged()
        QuickCommandWorker.schedule(app, session, append = true)
        return true
    }

    suspend fun enableTracking(messageId: String): Boolean = withContext(Dispatchers.IO) {
        queueTrackingAction(messageId, operationId())
    }

    internal fun queueTrackingAction(
        messageId: String,
        operationId: String,
        sessionId: String? = null,
        await: Boolean = false,
    ): Boolean {
        val session = synchronized(lock) {
            val current = accountLocked() ?: return false
            val stored = checkNotNull(disk)
            if ((sessionId != null && sessionId != current.sessionId) ||
                stored.queue.any { it.history.operationId == operationId } ||
                stored.queue.count { it.pending } >= MAX_PENDING ||
                messageId.length !in 1..200) return false
            val entry = newCommand("enable", "android-inbox", messageId, operationId)
            if (!persistLocked(stored.copy(queue = stored.queue + entry))) return false
            feedbackLocked(queuedFeedback())
            current.sessionId
        }
        onDashboardChanged()
        QuickCommandWorker.schedule(app, session, append = true, await = await)
        return true
    }

    suspend fun refresh(paths: Set<String>? = null) = withContext(Dispatchers.IO) {
        refreshing.withLock {
            val current = synchronized(lock) {
                val active = accountLocked() ?: return@withLock
                _state.value = _state.value.copy(refreshing = true, error = null)
                active
            }
            try {
                if (paths == null || COMMAND_DOCUMENT in paths) {
                    when (val result = api.catalog(current)) {
                        is ApiRead.Ok -> {
                            synchronized(lock) {
                                if (isCurrentLocked(current)) disk?.let { persistLocked(it.copy(catalog = result.value)) }
                            }
                            onDashboardChanged()
                        }
                        is ApiRead.Error -> reportError(current, result.message)
                    }
                }
                if (paths == null || INBOX_DOCUMENT in paths) {
                    inbox.withLock { refreshInbox(current) }
                }
                if (synchronized(lock) { isCurrentLocked(current) && disk?.queue.orEmpty().any { it.pending } })
                    QuickCommandWorker.schedule(app, current.sessionId, append = false)
            } finally {
                synchronized(lock) {
                    if (isCurrentLocked(current)) _state.value = _state.value.copy(refreshing = false)
                }
            }
        }
    }

    suspend fun setInboxFilters(module: String?, severity: String?) = withContext(Dispatchers.IO) {
        inbox.withLock {
            val current = synchronized(lock) {
                val active = accountLocked() ?: return@withLock
                if (_state.value.inboxModule == module && _state.value.inboxSeverity == severity) return@withLock
                pageCount = 1
                val cached = disk?.inbox?.takeIf { module == null && severity == null }
                _state.value = _state.value.copy(
                    inboxModule = module, inboxSeverity = severity, messages = cached?.messages.orEmpty(),
                    nextCursor = cached?.nextCursor, error = null, loadingMore = true,
                )
                active
            }
            try { refreshInbox(current) }
            finally { inboxLoadingFinished(current) }
        }
    }

    suspend fun loadMoreMessages() = withContext(Dispatchers.IO) {
        inbox.withLock {
            val (current, view, cursor) = synchronized(lock) {
                val active = accountLocked() ?: return@withLock
                val view = _state.value
                val next = view.nextCursor ?: return@withLock
                _state.value = view.copy(loadingMore = true, error = null)
                Triple(active, view, next)
            }
            try {
                when (val result = api.inbox(current, view.inboxModule, view.inboxSeverity, cursor)) {
                    is ApiRead.Ok -> synchronized(lock) {
                        if (!isCurrentLocked(current)) return@synchronized
                        pageCount++
                        val page = result.value
                        _state.value = _state.value.copy(
                            messages = (_state.value.messages + page.messages).distinctBy { it.id },
                            nextCursor = page.nextCursor, unreadCount = page.unreadCount, reminder = page.reminder,
                        )
                        page.messages.filter { it.readAt != null }.forEach { notifications.cancel(it.id) }
                    }
                    is ApiRead.Error -> reportError(current, result.message)
                }
            } finally { inboxLoadingFinished(current) }
        }
    }

    private fun inboxLoadingFinished(current: CommandAccount) = synchronized(lock) {
        if (isCurrentLocked(current)) _state.value = _state.value.copy(loadingMore = false)
    }

    suspend fun setRead(messageId: String, read: Boolean): Boolean =
        inboxMutation(InboxMutation(kind = "read", messageId = messageId, read = read))

    suspend fun saveReminder(enabled: Boolean, hours: Int): Boolean =
        inboxMutation(InboxMutation(kind = "reminder", enabled = enabled, hours = hours))

    private suspend fun inboxMutation(mutation: InboxMutation): Boolean = withContext(Dispatchers.IO) {
        inbox.withLock {
            val current = synchronized(lock) {
                val active = accountLocked() ?: return@withLock false
                _state.value = _state.value.copy(error = null)
                active
            }
            when (val result = api.mutate(current, mutation, dispatch = mutationDispatch(current))) {
                is Delivery.Accepted -> {
                    synchronized(lock) {
                        if (!isCurrentLocked(current)) return@withLock false
                        if (mutation.read == true) mutation.messageId?.let(notifications::cancel)
                        applyInboxMutationLocked(mutation)
                    }
                    refreshInbox(current)
                    synchronized(lock) { isCurrentLocked(current) }
                }
                is Delivery.Rejected -> { reportError(current, result.message); false }
                is Delivery.Transient -> { reportError(current, result.message); false }
            }
        }
    }

    private fun applyInboxMutationLocked(mutation: InboxMutation) {
        val view = _state.value
        val readAt = Instant.now().toString().takeIf { mutation.read == true }
        fun updateMessages(messages: List<SystemMessage>) = messages.map { item ->
            if (item.id == mutation.messageId && mutation.read != null)
                item.copy(readAt = item.readAt?.takeIf { mutation.read } ?: readAt)
            else item
        }
        val previous = view.messages.find { it.id == mutation.messageId }
        val delta = when {
            previous == null -> 0
            mutation.read == true && previous.readAt == null -> -1
            mutation.read == false && previous.readAt != null -> 1
            else -> 0
        }
        val reminder = if (mutation.enabled != null && mutation.hours != null)
            TrackingReminder(mutation.enabled, mutation.hours) else view.reminder
        val unread = (view.unreadCount + delta).coerceAtLeast(0)
        val stored = disk
        val cached = stored?.inbox
        if (stored != null && cached != null) persistLocked(stored.copy(inbox = cached.copy(
            messages = updateMessages(cached.messages), unreadCount = unread, reminder = reminder,
        )))
        _state.value = _state.value.copy(
            messages = updateMessages(view.messages), unreadCount = unread, reminder = reminder,
        )
    }

    private suspend fun refreshInbox(current: CommandAccount) {
        val (view, pages) = synchronized(lock) {
            if (!isCurrentLocked(current)) return
            _state.value to pageCount
        }
        val result = api.inbox(current, view.inboxModule, view.inboxSeverity)
        if (result is ApiRead.Error) {
            reportError(current, result.message)
            return
        }
        val first = (result as ApiRead.Ok).value
        var cursor = first.nextCursor
        val messages = first.messages.toMutableList()
        repeat(pages - 1) {
            val next = cursor ?: return@repeat
            when (val more = api.inbox(current, view.inboxModule, view.inboxSeverity, next)) {
                is ApiRead.Error -> {
                    reportError(current, more.message)
                    return
                }
                is ApiRead.Ok -> {
                    cursor = more.value.nextCursor
                    messages.addAll(more.value.messages)
                }
            }
        }
        val unfiltered = if (view.inboxModule == null && view.inboxSeverity == null) first else
            (api.inbox(current, null, null) as? ApiRead.Ok)?.value
        synchronized(lock) {
            if (!isCurrentLocked(current)) return
            if (unfiltered != null) observeInboxLocked(current, unfiltered)
            _state.value = _state.value.copy(
                messages = messages.distinctBy { it.id }, reminder = first.reminder,
                unreadCount = first.unreadCount, inboxLoaded = true, nextCursor = cursor, inboxModules = first.modules,
            )
            messages.filter { it.readAt != null }.forEach { notifications.cancel(it.id) }
        }
    }

    private fun observeInboxLocked(current: CommandAccount, page: InboxPage) {
        val currentDisk = checkNotNull(disk)
        val seen = currentDisk.seenImportantIds.toSet()
        val important = page.messages.filter { it.severity == "warning" || it.severity == "critical" }
        val updated = currentDisk.copy(inbox = page,
            seenImportantIds = (currentDisk.seenImportantIds + important.map { it.id }).distinct().takeLast(300))
        if (!persistLocked(updated) || !prefs.systemMessageNotifications || !notifications.canPost()) return
        val cutoff = Instant.now().minus(1, ChronoUnit.DAYS)
        important.filter { message ->
            message.id !in seen && message.readAt == null &&
                runCatching { Instant.parse(message.createdAt) > cutoff }.getOrDefault(false)
        }.take(3).asReversed().forEach { notifications.post(it, current.sessionId) }
    }

    internal suspend fun drain(sessionId: String): Boolean = sending.withLock {
        var applied = false
        try {
            while (true) {
                val (current, command) = synchronized(lock) {
                    val active = accountLocked() ?: return@withLock false
                    if (active.sessionId != sessionId) return@withLock false
                    val pending = disk?.queue.orEmpty().firstOrNull { it.pending } ?: return@withLock false
                    if (!pending.history.recentAsOf(Instant.now().minus(30, ChronoUnit.DAYS))) {
                        if (!replaceLocked(pending.copy(history = pending.history.copy(
                                status = "rejected", message = "Командын хүчинтэй хугацаа дууссан.",
                            )))) return@withLock true
                        active to null
                    } else if (pending.actionMessageId == null && !prefs.quickCommandsEnabled) {
                        if (!replaceLocked(pending.copy(history = pending.history.copy(
                                status = "failed", message = "Шуурхай команд унтраалттай.",
                            )))) return@withLock true
                        active to null
                    } else {
                        val next = pending.copy(history = pending.history.copy(status = "sending", message = null))
                        if (!replaceLocked(next)) return@withLock true
                        feedbackLocked("Команд илгээж байна…")
                        active to next
                    }
                }
                if (command == null) continue
                onDashboardChanged()
                val delivery = try {
                    api.submit(current, command, mutationDispatch(current, command))
                } catch (cancelled: CancellationException) {
                    synchronized(lock) {
                        if (isCurrentLocked(current) && disk?.queue.orEmpty().any {
                                it.history.operationId == command.history.operationId && it.pending
                            }) {
                            replaceLocked(command.copy(history = command.history.copy(status = "pending")))
                            feedbackLocked(queuedFeedback())
                        }
                    }
                    onDashboardChanged()
                    throw cancelled
                }
                if (delivery is Delivery.Accepted) applied = true
                val retry = synchronized(lock) {
                    if (!isCurrentLocked(current, checkCredential = true)) return@withLock false
                    val present = disk?.queue.orEmpty().find { it.history.operationId == command.history.operationId }
                    if (present?.pending != true) return@synchronized false
                    val next = when (delivery) {
                        is Delivery.Accepted -> command.finished("completed", delivery.message, delivery.code, delivery.executedAt)
                        is Delivery.Rejected -> command.finished("rejected", delivery.message, delivery.code, delivery.executedAt)
                        is Delivery.Transient -> {
                            val attempts = command.attempts + 1
                            val retrying = attempts < MAX_ATTEMPTS
                            command.copy(attempts = attempts, history = command.history.copy(
                                status = if (retrying) "pending" else "failed",
                                message = if (retrying) safeMessage(delivery.message, NETWORK_ERROR)
                                    else "Командыг дахин илгээх боломжтой.",
                                retryable = !retrying,
                            ))
                        }
                    }
                    if (!replaceLocked(next)) return@withLock true
                    if (delivery is Delivery.Accepted) command.actionMessageId?.let(notifications::cancel)
                    feedbackLocked(if (next.pending) "Дахин илгээхээр хүлээж байна."
                        else next.history.message ?: "Команд дууслаа.")
                    next.pending
                }
                onDashboardChanged()
                if (retry) return@withLock true
            }
            @Suppress("UNREACHABLE_CODE")
            false
        } finally {
            if (applied && synchronized(lock) { accountLocked()?.sessionId == sessionId }) {
                onCommandCompleted()
                refresh(setOf(COMMAND_DOCUMENT, INBOX_DOCUMENT))
            }
        }
    }

    private fun mutationDispatch(current: CommandAccount, entry: QueuedCommand? = null): Dispatch = { call, callback ->
        synchronized(lock) {
            val pending = entry == null || disk?.queue.orEmpty().any {
                it.history.operationId == entry.history.operationId && it.pending
            }
            val allowed = entry == null || entry.actionMessageId != null || prefs.quickCommandsEnabled
            if (pending && allowed && isCurrentLocked(current, checkCredential = true)) {
                call.enqueue(callback)
                true
            } else false
        }
    }

    private fun QueuedCommand.finished(status: String, message: String, code: String?, executedAt: String?): QueuedCommand {
        val fallback = if (status == "completed") "Команд биеллээ." else "Командыг хүлээж авсангүй."
        return copy(history = history.copy(
            status = status, message = safeMessage(message, fallback), code = code ?: history.code,
            executedAt = executedAt ?: Instant.now().toString(), retryable = false,
        ))
    }

    private fun safeMessage(message: String, fallback: String): String =
        if (listOfNotNull(account?.secret, secrets.getSmsSecret()).any { message.contains(it) }) fallback else message

    private fun newCommand(
        command: String,
        source: String,
        actionMessageId: String? = null,
        id: String = operationId(),
        submittedAt: Instant = Instant.now(),
        timezone: String = ZoneId.systemDefault().id,
    ) = QueuedCommand(
        history = CommandHistoryEntry(
            id, command, submittedAt = submittedAt.toString(), source = source, status = "pending", hasOriginal = true,
        ),
        timezone = timezone, actionMessageId = actionMessageId,
    )

    private fun queuedFeedback(): String =
        if (app.getSystemService(ConnectivityManager::class.java)?.activeNetwork == null)
            "Офлайн байна. Холбогдоход командыг илгээнэ."
        else "Командыг илгээхээр хадгаллаа."

    private fun feedbackLocked(message: String) {
        feedback = message.lineSequence().firstOrNull().orEmpty().take(180) to Instant.now().plusSeconds(30)
    }

    private fun replaceLocked(entry: QueuedCommand): Boolean {
        val stored = checkNotNull(disk)
        return persistLocked(stored.copy(queue = stored.queue.map {
            if (it.history.operationId == entry.history.operationId) entry else it
        }))
    }

    private fun preferences() = QuickCommandState(
        enabled = prefs.quickCommandsEnabled,
        allowLocked = prefs.quickCommandsOnLockScreen,
        systemNotifications = prefs.systemMessageNotifications,
    )

    private fun accountLocked(): CommandAccount? {
        if (life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY || suspended) return null
        val credential = secrets.mobileCredential() ?: return null
        val current = CommandAccount(credential.sessionId, prefs.baseUrl, credential.secret)
        if (current.matches(account)) {
            account = current
            return current
        }
        val stored = secrets.readQuickCommands(current.sessionId)?.let {
            runCatching { LifeJson.decodeFromString(QuickCommandDisk.serializer(), it) }.getOrNull()
        }?.takeIf { it.baseUrl == current.baseUrl } ?: QuickCommandDisk(current.baseUrl)
        val restored = stored.copy(queue = stored.queue.map { entry ->
            if (entry.history.status == "sending") entry.copy(history = entry.history.copy(status = "pending")) else entry
        }).retain(Instant.now())
        account = current
        disk = restored
        pageCount = 1
        feedback = null
        val cached = restored.inbox
        _state.value = preferences().copy(
            messages = cached?.messages.orEmpty(), unreadCount = cached?.unreadCount ?: 0,
            reminder = cached?.reminder ?: TrackingReminder(), inboxLoaded = cached != null,
            nextCursor = cached?.nextCursor, inboxModules = cached?.modules.orEmpty(),
        )
        persistLocked(restored)
        return current
    }

    private fun isCurrentLocked(current: CommandAccount, checkCredential: Boolean = false): Boolean =
        !suspended && current.matches(account) && prefs.baseUrl == current.baseUrl &&
            (!checkCredential || secrets.mobileCredential()?.sessionId == current.sessionId)

    private fun persistLocked(value: QuickCommandDisk): Boolean {
        val current = account ?: return false
        val retained = value.retain(Instant.now())
        val persisted = secrets.saveQuickCommands(current.sessionId,
            LifeJson.encodeToString(QuickCommandDisk.serializer(), retained))
        if (!persisted) return false
        disk = retained
        publishLocked()
        return true
    }

    private fun publishLocked() {
        val cached = disk
        val catalog = cached?.catalog
        val visible = cached?.queue.orEmpty().map { it.history }
        val history = (visible + catalog?.history.orEmpty())
            .distinctBy { it.operationId }.sortedByDescending { it.submittedAt }
        _state.value = _state.value.copy(
            enabled = prefs.quickCommandsEnabled,
            allowLocked = prefs.quickCommandsOnLockScreen,
            systemNotifications = prefs.systemMessageNotifications,
            commands = catalog?.commands.orEmpty().filterNot { it.code in retiredCommandCodes },
            commandAvailable = catalog?.available == true,
            history = history,
        )
    }

    private fun reportError(current: CommandAccount, message: String) = synchronized(lock) {
        if (isCurrentLocked(current)) _state.value = _state.value.copy(error = safeMessage(message, API_ERROR))
    }

    companion object {
        internal const val COMMAND_DOCUMENT = "quick-command/data.json"
        internal const val INBOX_DOCUMENT = "life-inbox/data.json"
        private const val MAX_PENDING = 50
        private const val MAX_ATTEMPTS = 6
    }
}
