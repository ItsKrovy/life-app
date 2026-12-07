package life.android.desktop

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
import life.android.security.withDeviceAuthorization
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

@Serializable
data class ShutdownCommand(val id: String, val requestedAt: Long, val expiresAt: Long, val status: String, val message: String? = null)
@Serializable
data class DesktopDevice(val id: String, val name: String, val enabled: Boolean, val commands: List<ShutdownCommand> = emptyList())
@Serializable
private data class DesktopResponse(val ok: Boolean = false, val devices: List<DesktopDevice> = emptyList(), val error: String? = null, val serverTime: Long = 0)
data class DesktopState(val devices: List<DesktopDevice> = emptyList(), val loaded: Boolean = false, val busy: Boolean = false, val error: String? = null)

class DesktopRepository(private val secrets: SecretStore, private val prefs: PrefsStore) {
    private val client = OkHttpClient.Builder().followRedirects(false).callTimeout(25, TimeUnit.SECONDS).build()
    private val mutable = MutableStateFlow(DesktopState())
    val state = mutable.asStateFlow()
    private val lock = Mutex()
    private var epoch = 0
    private var serverOffset = 0L
    // Retain the exact ID/timestamp after an uncertain response. No automatic shutdown retry.
    private val pending = mutableMapOf<String, Pair<String, Long>>()
    fun clear() { epoch++; pending.clear(); mutable.value = DesktopState() }
    suspend fun refresh() = send(buildJsonObject { put("action", "read") })
    suspend fun shutdown(deviceId: String) {
        pending[deviceId]?.let { if (System.currentTimeMillis() + serverOffset - it.second >= 60_000) pending.remove(deviceId) }
        val attempt = pending.getOrPut(deviceId) { UUID.randomUUID().toString() to (System.currentTimeMillis() + serverOffset) }
        send(buildJsonObject {
            put("action", "shutdown"); put("deviceId", deviceId)
            put("commandId", attempt.first); put("requestedAt", attempt.second)
        }, deviceId)
    }
    suspend fun cancel(deviceId: String, commandId: String) = send(buildJsonObject {
        put("action", "cancel"); put("deviceId", deviceId); put("commandId", commandId)
    })
    private suspend fun send(body: JsonObject, requestedDevice: String? = null) = lock.withLock {
        val originalEpoch = epoch
        val secret = secrets.get() ?: return@withLock
        val base = prefs.baseUrl
        mutable.value = mutable.value.copy(busy = true, error = null)
        try {
            val result = withContext(Dispatchers.IO) {
                val request = Request.Builder().url(base.trimEnd('/') + "/api/kotlin?module=desktop")
                    .withDeviceAuthorization(secret)
                    .post(body.toString().toRequestBody("application/json".toMediaType())).build()
                client.newCall(request).execute().use { response ->
                    if (response.code == 404 || response.code == 405) throw IllegalStateException("Алсын хаалтыг идэвхжүүлэхийн тулд Life бэкендийг шинэчлээрэй.")
                    LifeJson.decodeFromString<DesktopResponse>(response.body?.string().orEmpty())
                }
            }
            if (epoch != originalEpoch || prefs.baseUrl != base || secrets.get() != secret) return@withLock
            if (!result.ok) throw IllegalStateException(result.error ?: "Алсын хяналт байхгүй.")
            serverOffset = result.serverTime - System.currentTimeMillis()
            requestedDevice?.let { pending.remove(it) }
            mutable.value = DesktopState(devices = result.devices, loaded = true)
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            if (epoch == originalEpoch) mutable.value = mutable.value.copy(busy = false, error = if (e is IllegalStateException) e.message else "Холбоо тасалсан. PC дахин оролдхоос өмнө таны хүсэлтийг хүлээн авсан эсэхийг шалгахын тулд сэргээх.")
        } finally {
            if (epoch == originalEpoch) mutable.value = mutable.value.copy(busy = false)
        }
    }
}
