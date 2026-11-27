package life.android.movies

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import life.android.data.LifeJson
import life.android.data.PrefsStore
import life.android.data.SecretStore
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

class MovieRepository(private val secrets: SecretStore, private val prefs: PrefsStore) {
    private val mutable = MutableStateFlow(MovieState())
    val state = mutable.asStateFlow()
    private val lock = Mutex()
    private var epoch = 0
    private val client = OkHttpClient.Builder().callTimeout(60, TimeUnit.SECONDS).build()
    fun clear() { epoch++; mutable.value = MovieState() }
    private suspend fun request(operation: MovieRequest): MovieResult = withContext(Dispatchers.IO) {
        try {
            val secret = secrets.get() ?: return@withContext MovieResult(error = "Дахиад нэвтрээрэй.")
            val request = Request.Builder().url(prefs.baseUrl.trimEnd('/') + "/api/kotlin?module=movies")
                .header("x-mobile-secret", secret)
                .post(LifeJson.encodeToString(MovieRequest.serializer(), operation).toRequestBody("application/json".toMediaType())).build()
            client.newCall(request).execute().use { response ->
                if (response.code == 401) MovieResult(error = "Таны сеанс хүчин төгөлдөр болсон. Дахин нэвтрээрэй.")
                else LifeJson.decodeFromString(MovieResult.serializer(), response.body?.string().orEmpty())
            }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { MovieResult(error = "Холбож чадаагүй. Холбоог шалгаж, дахин туршаарай.") }
    }
    suspend fun catalog(operation: MovieRequest): MovieResult {
        val ticket = epoch
        val result = request(operation)
        return if (ticket == epoch) result else MovieResult(error = "Нэвтрэх төлөв өөрчлөгдлөө. Үзэх жагсаалтаа дахин нээнэ үү.")
    }
    suspend fun refresh() = operation(MovieRequest())
    suspend fun operation(operation: MovieRequest) = lock.withLock {
        if (operation.action != "read" && (!mutable.value.loaded || mutable.value.needsRefresh)) return@withLock
        val ticket = epoch
        val op = operation.copy(updatedAt = mutable.value.data.updatedAt)
        mutable.value = mutable.value.copy(busy = true, error = null)
        try {
            val result = request(op)
            if (ticket != epoch) return@withLock
            mutable.value = if (result.ok && result.data != null) MovieState(data = result.data, loaded = true)
            else mutable.value.copy(busy = false, error = result.error ?: "Санах жагсаалтыг хадгалах боломжгүй.", needsRefresh = operation.action != "read" || mutable.value.needsRefresh)
        } finally { if (ticket == epoch) mutable.value = mutable.value.copy(busy = false) }
    }
}
