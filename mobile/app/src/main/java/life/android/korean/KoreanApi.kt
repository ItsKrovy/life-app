package life.android.korean

import life.android.data.LifeJson
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

class KoreanApi(private val client: OkHttpClient = OkHttpClient.Builder().connectTimeout(15, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS).callTimeout(35, TimeUnit.SECONDS).build()) {
    fun operation(baseUrl: String, secret: String, operation: KoreanOperation): KoreanResult {
        val body = LifeJson.encodeToString(KoreanOperation.serializer(), operation)
        val request = Request.Builder().url(baseUrl.trimEnd('/') + "/api/korean/operation")
            .header("x-mobile-secret", secret).header("Accept", "application/json")
            .post(body.toRequestBody("application/json".toMediaType())).build()
        return try {
            client.newCall(request).execute().use { response ->
                val raw = response.body?.string().orEmpty()
                runCatching { LifeJson.decodeFromString(KoreanResult.serializer(), raw) }.getOrElse {
                    KoreanResult(false, error = if (response.code == 401) "Sign in again to access Korean learning." else "Learning server unavailable. Saved work is preserved.", status = response.code)
                }
            }
        } catch (_: Exception) { KoreanResult(false, error = "Connection interrupted. Your local draft is preserved; refresh before retrying submission.") }
    }
}
