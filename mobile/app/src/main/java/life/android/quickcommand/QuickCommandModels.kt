package life.android.quickcommand

import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

internal val retiredCommandCodes = setOf("05", "06", "07", "09", "10")
internal val retiredCommand = Regex("^\\s*(?:05|06|07|09|10|fast\\s+(?:start|end)|note|movie|grade)(?=$|\\s|-)", RegexOption.IGNORE_CASE)
internal const val RETIRED_COMMAND_MESSAGE = "Энэ командыг Android апп дээр ашиглах боломжгүй."

@Serializable
data class CommandDefinition(
    val code: String,
    val name: String,
    val aliases: List<String> = emptyList(),
    val description: String = "",
    val usage: String,
    val examples: List<String> = emptyList(),
    val available: Boolean = true,
)

@Serializable
data class CommandHistoryEntry(
    val operationId: String,
    val command: String,
    val code: String? = null,
    val submittedAt: String,
    val executedAt: String? = null,
    val source: String,
    val status: String,
    val message: String? = null,
    val retryable: Boolean = false,
    val hasOriginal: Boolean = false,
)

@Serializable
data class TrackingReminder(val enabled: Boolean = false, val hours: Int = 6)

@Serializable
data class SystemMessageAction(val id: String, val label: String, val module: String? = null)

@Serializable
data class SystemMessage(
    val id: String,
    val type: String,
    val module: String,
    val title: String,
    val body: String,
    val severity: String,
    val createdAt: String,
    val readAt: String? = null,
    val source: String? = null,
    val actions: List<SystemMessageAction> = emptyList(),
)

data class QuickCommandState(
    val enabled: Boolean = false,
    val allowLocked: Boolean = false,
    val systemNotifications: Boolean = true,
    val commands: List<CommandDefinition> = emptyList(),
    val history: List<CommandHistoryEntry> = emptyList(),
    val messages: List<SystemMessage> = emptyList(),
    val unreadCount: Int = 0,
    val reminder: TrackingReminder = TrackingReminder(),
    val refreshing: Boolean = false,
    val error: String? = null,
    val nextCursor: String? = null,
    val loadingMore: Boolean = false,
    val commandAvailable: Boolean = false,
    val inboxLoaded: Boolean = false,
    val inboxModule: String? = null,
    val inboxSeverity: String? = null,
    val inboxModules: List<String> = emptyList(),
)

@Serializable
internal data class CommandCatalog(
    val version: Int,
    val commands: List<CommandDefinition>,
    val history: List<CommandHistoryEntry> = emptyList(),
    val available: Boolean = true,
)

@Serializable
internal data class InboxPage(
    val version: Int,
    val messages: List<SystemMessage>,
    val unreadCount: Int,
    val reminder: TrackingReminder,
    val nextCursor: String? = null,
    val modules: List<String> = emptyList(),
)

@Serializable
internal data class CommandSubmission(
    val operationId: String,
    val command: String,
    val submittedAt: String,
    val timezone: String,
    val source: String = "android-notification",
    val version: Int = 1,
)

@Serializable
internal data class CommandResult(
    val version: Int? = null,
    val ok: Boolean = false,
    val code: String? = null,
    val message: String? = null,
    val operationId: String? = null,
    val executedAt: String? = null,
    val data: CommandHelp? = null,
)

@Serializable
internal data class CommandHelp(val commands: List<CommandDefinition> = emptyList())

@Serializable
internal data class InboxMutation(
    val kind: String,
    val messageId: String? = null,
    val read: Boolean? = null,
    val action: String? = null,
    val operationId: String? = null,
    val enabled: Boolean? = null,
    val hours: Int? = null,
    val version: Int = 1,
)

@Serializable
internal data class QueuedCommand(
    val history: CommandHistoryEntry,
    val timezone: String,
    val actionMessageId: String? = null,
    val attempts: Int = 0,
) {
    val pending: Boolean get() = history.status == "pending" || history.status == "sending"
}

@Serializable
internal data class QuickCommandDisk(
    val baseUrl: String,
    val replyToken: String = operationId(),
    val queue: List<QueuedCommand> = emptyList(),
    val seenImportantIds: List<String> = emptyList(),
    val inbox: InboxPage? = null,
    val catalog: CommandCatalog? = null,
) {
    fun retain(now: Instant): QuickCommandDisk {
        val cutoff = now.minus(30, ChronoUnit.DAYS)
        val kept = queue.filter { it.pending || it.history.recentAsOf(cutoff) }
        val terminal = kept.asReversed().filterNot { it.pending }.take(100)
            .mapTo(mutableSetOf()) { it.history.operationId }
        return copy(queue = kept.filter { it.pending || it.history.operationId in terminal })
    }
}

internal fun CommandHistoryEntry.recentAsOf(cutoff: Instant): Boolean =
    runCatching { Instant.parse(submittedAt) > cutoff }.getOrDefault(false)

internal fun operationId(): String = UUID.randomUUID().toString().replace("-", "")

internal const val MAX_COMMAND_LENGTH = 1200

internal fun sanitizeReply(raw: CharSequence, configuredSecrets: List<String>): String? {
    if (raw.length > MAX_COMMAND_LENGTH) return null
    val text = raw.toString()
    if (text.isBlank() || text.any { it.isISOControl() && it !in "\t\r\n" }) return null
    if (configuredSecrets.any { it.isNotBlank() && text.contains(it) }) return null
    // Credentials cannot be supplied through the command surface.
    if (Regex("""(?i)\b(?:bearer\s+\S|(?:x-(?:mobile|sms)-secret|(?:mobile|sms)_secret|password|api[_ -]?key)\s*[:=])""")
            .containsMatchIn(text)) return null
    return text
}

internal fun canReceiveReply(deviceLocked: Boolean, keyguardShowing: Boolean, allowLocked: Boolean): Boolean =
    !deviceLocked && (!keyguardShowing || allowLocked)
