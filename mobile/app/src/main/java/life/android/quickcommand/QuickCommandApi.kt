package life.android.quickcommand

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.KSerializer
import life.android.data.LifeJson
import life.android.security.withDeviceAuthorization
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

internal class CommandAccount(val sessionId: String, val baseUrl: String, val secret: String) {
    fun matches(other: CommandAccount?): Boolean =
        other != null && sessionId == other.sessionId && baseUrl == other.baseUrl
}

internal class QuickCommandApi(client: OkHttpClient = OkHttpClient()) {
    private val client = client.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .callTimeout(90, TimeUnit.SECONDS)
        .build()

    fun cancelCalls() = client.dispatcher.cancelAll()

    suspend fun catalog(account: CommandAccount) =
        request(account, "quick-command").decode(CommandCatalog.serializer()) { it.version == 1 }

    suspend fun inbox(account: CommandAccount, module: String?, severity: String?, cursor: String? = null) =
        request(account, "life-inbox", query = mapOf("messageModule" to module, "severity" to severity, "cursor" to cursor))
            .decode(InboxPage.serializer()) { it.version == 1 }

    suspend fun submit(account: CommandAccount, entry: QueuedCommand, dispatch: Dispatch = DefaultDispatch): Delivery {
        val history = entry.history
        if (entry.actionMessageId != null) {
            return mutate(account, InboxMutation(
                kind = "action", messageId = entry.actionMessageId, action = "enable-tracking",
                operationId = history.operationId,
            ), dispatch)
        }
        if (history.code in retiredCommandCodes || retiredCommand.containsMatchIn(history.command)) {
            return Delivery.Rejected(RETIRED_COMMAND_MESSAGE, history.code, null)
        }
        val payload = LifeJson.encodeToString(CommandSubmission.serializer(), CommandSubmission(
            history.operationId, history.command, history.submittedAt, entry.timezone,
        ))
        return request(account, "quick-command", payload, timezone = entry.timezone, dispatch = dispatch)
            .delivery(history.operationId)
    }

    suspend fun mutate(account: CommandAccount, mutation: InboxMutation, dispatch: Dispatch = DefaultDispatch): Delivery {
        val payload = LifeJson.encodeToString(InboxMutation.serializer(), mutation)
        return request(account, "life-inbox", payload, dispatch = dispatch).delivery()
    }

    private suspend fun request(
        account: CommandAccount,
        module: String,
        payload: String? = null,
        query: Map<String, String?> = emptyMap(),
        timezone: String? = null,
        dispatch: Dispatch = DefaultDispatch,
    ): WireReply {
        val url = (account.baseUrl.trimEnd('/') + "/api/kotlin").toHttpUrlOrNull()?.newBuilder()
            ?.addQueryParameter("module", module)
            ?.apply { query.forEach { (key, value) -> if (value != null) addQueryParameter(key, value) } }
            ?.build() ?: return WireReply(400, "")
        val request = runCatching { Request.Builder().url(url)
            .withDeviceAuthorization(account.secret)
            .header("Accept", "application/json")
            .apply {
                if (timezone != null) header("x-timezone", timezone)
                if (payload != null) post(payload.toRequestBody("application/json".toMediaType()))
            }.build() }.getOrElse { return WireReply(400, "") }
        return suspendCancellableCoroutine { continuation ->
            val call = client.newCall(request)
            continuation.invokeOnCancellation { call.cancel() }
            val callback = object : Callback {
                override fun onFailure(call: Call, e: IOException) {
                    continuation.resume(WireReply(0, ""))
                }

                override fun onResponse(call: Call, response: Response) {
                    response.use {
                        val body = try {
                            val source = it.body?.source()
                            if (source == null || source.request(MAX_RESPONSE_BYTES + 1L)) ""
                            else source.readUtf8()
                        } catch (_: IOException) {
                            continuation.resume(WireReply(0, ""))
                            return
                        }
                        continuation.resume(WireReply(it.code, body))
                    }
                }
            }
            if (!dispatch(call, callback)) continuation.resume(WireReply(401, ""))
        }
    }
}

private const val MAX_RESPONSE_BYTES = 1_000_000
internal typealias Dispatch = (Call, Callback) -> Boolean
private val DefaultDispatch: Dispatch = { call, callback -> call.enqueue(callback); true }
internal const val NETWORK_ERROR = "Сүлжээ эсвэл сервертэй холбогдож чадсангүй."
internal const val API_ERROR = "Серверийн хариуг уншиж чадсангүй."

private data class WireReply(val status: Int, val body: String) {
    private fun result(): CommandResult? =
        runCatching { LifeJson.decodeFromString(CommandResult.serializer(), body) }.getOrNull()
            ?.takeIf { it.version == 1 }

    private fun message(result: CommandResult?): String = when (status) {
        0 -> NETWORK_ERROR
        401, 403 -> "Серверийн хандалтыг шалгана уу."
        else -> result?.message?.take(2000)?.takeIf { it.isNotBlank() } ?: API_ERROR
    }

    fun <T> decode(serializer: KSerializer<T>, check: (T) -> Boolean): ApiRead<T> {
        if (status !in 200..299) return ApiRead.Error(message(result()))
        val parsed = runCatching { LifeJson.decodeFromString(serializer, body) }.getOrNull()
        return if (parsed != null && check(parsed)) ApiRead.Ok(parsed) else ApiRead.Error(API_ERROR)
    }

    fun delivery(operationId: String? = null): Delivery {
        val parsed = result()
        if (status == 0 || status == 408 || status == 429 || status in 500..599)
            return Delivery.Transient(message(parsed))
        if (status !in 200..299) return Delivery.Rejected(message(parsed), parsed?.code, parsed?.executedAt)
        // If a proxy lost or rewrote a successful response, retry the exact operation.
        if (parsed == null || (operationId != null && parsed.operationId != operationId))
            return Delivery.Transient(API_ERROR)
        val help = parsed.data?.commands?.takeIf { parsed.code == "99" }?.filterNot { it.code in retiredCommandCodes }
            ?.joinToString(" · ") { listOfNotNull(it.code, it.aliases.firstOrNull()).joinToString(" ") }
        return if (parsed.ok) Delivery.Accepted(help ?: parsed.message?.take(2000) ?: "Үйлдлийг гүйцэтгэлээ.", parsed.code, parsed.executedAt)
        else Delivery.Rejected(message(parsed), parsed.code, parsed.executedAt)
    }
}

internal sealed interface ApiRead<out T> {
    data class Ok<T>(val value: T) : ApiRead<T>
    data class Error(val message: String) : ApiRead<Nothing>
}

internal sealed interface Delivery {
    data class Accepted(val message: String, val code: String?, val executedAt: String?) : Delivery
    data class Rejected(val message: String, val code: String?, val executedAt: String?) : Delivery
    data class Transient(val message: String) : Delivery
}
