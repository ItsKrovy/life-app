package life.android.fasting

import android.content.Context
import android.os.SystemClock
import java.time.Instant
import java.time.ZoneId
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*
import life.android.data.LifeJson
import life.android.data.PrefsStore
import life.android.data.SecretStore
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

@Serializable
data class FastingLocal(
    val data: FastingData = FastingData(),
    val version: FastingVersion? = null,
    val pending: List<JsonObject> = emptyList(),
    val recordedEnd: JsonObject? = null,
)

data class FastingState(
    val data: FastingData = FastingData(),
    val loaded: Boolean = false,
    val busy: Boolean = false,
    val error: String? = null,
    val pending: Boolean = false,
    val conflict: Boolean = false,
    val recordedEnd: JsonObject? = null,
    val catalogVersion: Int = 1,
    val remote: FastingData? = null,
)

class FastingRepository(
    context: Context,
    private val secrets: SecretStore,
    private val prefs: PrefsStore,
    private val reminders: FastingReminders,
) {
    private val disk = context.getSharedPreferences("fasting-cache-v1", Context.MODE_PRIVATE)
    private var local =
        runCatching {
                LifeJson.decodeFromString(FastingLocal.serializer(), disk.getString("cache", "")!!)
            }
            .getOrDefault(FastingLocal())
    private val mutable =
        MutableStateFlow(
            FastingState(
                local.data,
                local.version != null,
                pending = local.pending.isNotEmpty(),
                recordedEnd = local.recordedEnd,
            )
        )
    val state = mutable.asStateFlow()
    private val lock = Mutex()
    private var epoch = 0
    private var anchorAt = System.currentTimeMillis()
    private var anchorMono = SystemClock.elapsedRealtime()
    private var anchorWall = System.currentTimeMillis()

    fun now() = anchorAt + SystemClock.elapsedRealtime() - anchorMono

    fun clockUncertain() =
        kotlin.math.abs(
            System.currentTimeMillis() - anchorWall - (SystemClock.elapsedRealtime() - anchorMono)
        ) > 60000

    private val client =
        OkHttpClient.Builder().followRedirects(false).callTimeout(30, TimeUnit.SECONDS).build()

    private fun persist() {
        disk
            .edit()
            .putString("cache", LifeJson.encodeToString(FastingLocal.serializer(), local))
            .commit()
        updateStatus()
    }

    private fun statusSnapshot() =
        FastingSnapshot(active = local.data.active(), settings = local.data.settings)

    private fun updateStatus() = reminders.updateStatus(statusSnapshot())

    fun restoreStatus() {
        val snapshot =
            if (local.pending.isNotEmpty()) statusSnapshot()
            else reminders.cached() ?: statusSnapshot()
        reminders.updateStatus(snapshot)
    }

    fun clear() {
        epoch++
        local = FastingLocal()
        disk.edit().clear().commit()
        mutable.value = FastingState()
        reminders.reconcile(null)
    }

    private suspend fun request(body: JsonObject): FastingResult =
        withContext(Dispatchers.IO) {
            try {
                val secret =
                    secrets.get() ?: return@withContext FastingResult(error = "Дахиад нэвтрээрэй.")
                val req =
                    Request.Builder()
                        .url(prefs.baseUrl.trimEnd('/') + "/api/kotlin?module=fasting")
                        .header("x-mobile-secret", secret)
                        .header("x-timezone", ZoneId.systemDefault().id)
                        .post(body.toString().toRequestBody("application/json".toMediaType()))
                        .build()
                client.newCall(req).execute().use { response ->
                    if (response.code == 401 || response.code == 403)
                        FastingResult(error = "Дахиад нэвтрээрэй.")
                    else if (response.code == 404 || response.code == 405)
                        FastingResult(error = "Update the Life backend to enable Fasting.")
                    else {
                        val result =
                            LifeJson.decodeFromString(
                                FastingResult.serializer(),
                                response.body?.string().orEmpty(),
                            )
                        if (result.ok && (result.data == null || result.version == null))
                            FastingResult(error = "Update the Life backend to enable Fasting.")
                        else result
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                FastingResult(
                    error = "Офлайн · бүртгэгдсэн өөрчлөлтүүд энэ төхөөрөмж дээр үлдэнэ. Холбогдсоны дараа дахин туршаарай."
                )
            }
        }

    private fun accept(result: FastingResult) {
        val data = result.data ?: return
        local = local.copy(data = data, version = result.version)
        if (result.serverTime.isNotBlank()) {
            anchorAt = Instant.parse(result.serverTime).toEpochMilli()
            anchorMono = SystemClock.elapsedRealtime()
            anchorWall = System.currentTimeMillis()
        }
        mutable.value =
            FastingState(
                data,
                true,
                pending = local.pending.isNotEmpty(),
                recordedEnd = local.recordedEnd,
                catalogVersion = result.catalogVersion,
            )
        persist()
        reminders.reconcile(
            FastingSnapshot(
                data.active(),
                data.sessions
                    .filter { it.deletedAt == null && it.endedAt != null }
                    .maxByOrNull { it.startedAt },
                data.settings,
                data.futureReminder,
                result.version,
                result.serverTime,
                result.catalogVersion,
            ),
            now(),
        )
    }

    suspend fun refresh() = lock.withLock { synchronize() }

    suspend fun ensureLoaded() = lock.withLock {
        if (local.version == null ||
            fastingNeedsRefresh(local.version, reminders.cached()?.version, local.pending.isNotEmpty())
        ) synchronize()
    }

    /** A dashboard recovery already includes the document version, so only
     * load history when that version changed or a local command needs retry. */
    suspend fun refreshIfChanged(remote: FastingSnapshot?) = lock.withLock {
        if (fastingNeedsRefresh(local.version, remote?.version, local.pending.isNotEmpty())) {
            synchronize()
        }
    }

    private suspend fun synchronize() {
        val ticket = epoch
        mutable.value = mutable.value.copy(busy = true, error = null)
        try {
            val hadPending = local.pending.isNotEmpty()
            while (local.pending.isNotEmpty()) {
                var op = local.pending.first()
                if (op["expected"] == null) {
                    if (local.version == null) {
                        val read = request(buildJsonObject { put("action", "read") })
                        if (ticket != epoch) return
                        if (!read.ok || read.version == null) {
                            mutable.value =
                                mutable.value.copy(
                                    error = read.error ?: "Эхлэхийн өмнө бэкендийг шинэчлээрэй."
                                )
                            return
                        }
                        // Keep the optimistic draft until the pending operation is accepted.
                        local = local.copy(version = read.version)
                    }
                    op =
                        JsonObject(
                            op +
                                ("expected" to
                                    LifeJson.encodeToJsonElement(
                                        FastingVersion.serializer(),
                                        local.version!!,
                                    ))
                        )
                    local = local.copy(pending = listOf(op) + local.pending.drop(1))
                    persist()
                }
                val result = request(op)
                if (ticket != epoch) return
                if (!result.ok) {
                    val remote =
                        if (result.conflict) request(buildJsonObject { put("action", "read") }).data
                        else null
                    if (ticket != epoch) return
                    mutable.value =
                        mutable.value.copy(
                            error = result.error,
                            conflict = result.conflict,
                            pending = true,
                            remote = remote,
                        )
                    reminders.cancel()
                    return
                }
                local = local.copy(pending = local.pending.drop(1))
                if (op["action"]?.jsonPrimitive?.content == "end")
                    local = local.copy(recordedEnd = null)
                accept(result)
            }
            // Every successful command already returns the canonical document.
            // Later device changes arrive through Pusher, not a second read here.
            if (hadPending) return
            val result = request(buildJsonObject { put("action", "read") })
            if (ticket != epoch) return
            if (result.ok) accept(result)
            else {
                mutable.value = mutable.value.copy(error = result.error)
                reminders.cancel()
            }
        } finally {
            if (ticket == epoch) mutable.value = mutable.value.copy(busy = false)
        }
    }

    suspend fun action(change: JsonObject) =
        lock.withLock {
            val action = change["action"]?.jsonPrimitive?.content
            if (mutable.value.conflict && action != "end") return@withLock
            val at = Instant.ofEpochMilli(now()).toString()
            val op = buildJsonObject {
                change.forEach { (k, v) -> put(k, v) }
                put("operationId", UUID.randomUUID().toString())
                put("at", at)
            }
            val ending = if (action == "end") op else local.recordedEnd
            var data = local.data
            val id = change["id"]?.jsonPrimitive?.content
            if (action == "start") {
                if (data.active() != null) {
                    mutable.value = mutable.value.copy(error = "Удахгүй аль хэдийн идэвхтэй байна.")
                    return@withLock
                }
                val s =
                    FastingSession(
                        id!!,
                        change.getValue("startedAt").jsonPrimitive.content,
                        change.getValue("plannedDurationSeconds").jsonPrimitive.longOrNull,
                        null,
                        change.getValue("startTimeZone").jsonPrimitive.content,
                        at,
                        at,
                    )
                data = data.copy(sessions = data.sessions + s)
            } else if (action == "end")
                data =
                    data.copy(
                        sessions =
                            data.sessions.map {
                                if (it.id == id)
                                    it.copy(
                                        endedAt = change.getValue("endedAt").jsonPrimitive.content
                                    )
                                else it
                            }
                    )
            local = local.copy(data = data, pending = local.pending + op, recordedEnd = ending)
            persist()
            mutable.value = mutable.value.copy(data = data, pending = true, recordedEnd = ending)
            reminders.cancel()
            synchronize()
        }

    /** Explicit cloud choice preserves the original ending for a separate user action. */
    suspend fun useCloud() =
        lock.withLock {
            local = local.copy(pending = emptyList())
            persist()
            mutable.value = mutable.value.copy(conflict = false, pending = false)
            synchronize()
        }

    fun draftDescriptions(): List<String> =
        local.pending.map { op ->
            val action = op["action"]?.jsonPrimitive?.content.orEmpty()
            val values =
                listOf("startedAt", "plannedDurationSeconds", "endedAt", "note").mapNotNull { key ->
                    op[key]?.jsonPrimitive?.content?.let { value ->
                        when (key) {
                            "plannedDurationSeconds" ->
                                "Зорилго: " + fastingPlanLabel(value.toLongOrNull())
                            "startedAt" -> "Эхлэл: ${value}"
                            "endedAt" -> "Төгсгөл: ${value}"
                            else -> "тэмдэглэл: ${value}"
                        }
                    }
                }
            (listOf("Таны ${action} төсөл") + values).joinToString(" · ")
        }

    suspend fun keepMyChanges() =
        lock.withLock {
            val ticket = epoch
            val result = request(buildJsonObject { put("action", "read") })
            if (ticket != epoch || !result.ok || result.data == null) return@withLock
            // A rejected CAS has no receipt. A new explicit reconciliation gets new
            // operation IDs, preserving original user times and unrelated cloud fields.
            val commands =
                local.pending.map { op ->
                    JsonObject(
                        op.filterKeys { it != "expected" && it != "operationId" } +
                            ("operationId" to JsonPrimitive(UUID.randomUUID().toString()))
                    )
                }
            local = local.copy(data = result.data, version = result.version, pending = commands)
            mutable.value = mutable.value.copy(conflict = false, remote = null)
            persist()
            synchronize()
        }

    suspend fun applyRecordedEnd() {
        val end = local.recordedEnd ?: return
        val current = state.value.data.active() ?: return
        if (end["id"]?.jsonPrimitive?.content != current.id) return
        action(
            buildJsonObject {
                put("action", "end")
                put("id", current.id)
                put("endedAt", end.getValue("endedAt"))
            }
        )
    }
}
