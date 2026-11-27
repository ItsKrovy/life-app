package life.android.korean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import life.android.data.LifeJson
import life.android.data.PrefsStore
import life.android.data.SecretStore
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit
class KoreanRepository(private val secrets: SecretStore, private val prefs: PrefsStore) {
    private val mutable = MutableStateFlow(KoreanState())
    val state = mutable.asStateFlow()
    private val lock = Mutex()
    private val client = OkHttpClient.Builder().callTimeout(45, TimeUnit.SECONDS).build()
    private var epoch = 0
    fun clear() { epoch++; mutable.value = KoreanState() }
    suspend fun refresh() = operation(KoreanOperation())
    suspend fun operation(operation: KoreanOperation) = lock.withLock {
        val ticket = epoch
        val op = operation.copy(updatedAt = mutable.value.data.updatedAt)
        mutable.value = mutable.value.copy(busy = true, error = null)
        val result = withContext(Dispatchers.IO) {
            runCatching {
                val secret = secrets.get() ?: error("Дахиад нэвтрээрэй.")
                val body = LifeJson.encodeToString(KoreanOperation.serializer(), op)
                val request = Request.Builder().url(prefs.baseUrl.trimEnd('/') + "/api/korean/operation").header("x-mobile-secret", secret).post(body.toRequestBody("application/json".toMediaType())).build()
                client.newCall(request).execute().use { response -> LifeJson.decodeFromString(KoreanResult.serializer(), response.body?.string().orEmpty()) }
            }.getOrElse { KoreanResult(error = "Шалбарыг нийлүүлж чадахгүй байна. Холбоог шалгаж, дахин туршаарай.") }
        }
        if (ticket != epoch) return@withLock
        mutable.value = if (result.ok && result.data != null) KoreanState(data = result.data, loaded = true) else mutable.value.copy(busy = false, error = result.error ?: "Шалбарыг хадгалах боломжгүй.")
    }
}
