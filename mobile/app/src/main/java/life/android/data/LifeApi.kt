package life.android.data

import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import life.android.security.withDeviceAuthorization
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.TimeZone
import java.util.concurrent.TimeUnit

sealed class ApiResult {
    data class Ok(val snapshot: MobileSnapshot) : ApiResult()
    data class HttpError(val code: Int, val message: String) : ApiResult() {
        val unauthorized: Boolean get() = code == 401
        val serverDown: Boolean get() = code == 503 || code == 500
    }
    data class BadVersion(val version: Int) : ApiResult()
    data class Network(val message: String) : ApiResult()
}

internal class RealtimeAuthorizationFailure(val status: Int) : IOException("Realtime subscription was declined")

class LifeApi(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .followRedirects(false)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .callTimeout(35, TimeUnit.SECONDS)
        .build(),
) {
    @kotlinx.serialization.Serializable
    private data class VaultState(val privateOnly: Boolean, val realtime: RealtimeConfig?)

    internal fun encryptedRealtime(access: String): RealtimeConfig? {
        check(life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY)
        val request = Request.Builder()
            .url(life.android.BuildConfig.SECURITY_V2_HUB + "/api/security-v2/vault-state")
            .withDeviceAuthorization(access).build()
        return client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw RealtimeAuthorizationFailure(response.code)
            val body = response.body.source()
            check(!body.request(4097))
            val result = LifeJson.decodeFromString(VaultState.serializer(), body.readUtf8())
            check(result.privateOnly)
            result.realtime?.also { check(it.channel == "presence-life-documents") }
        }
    }

    fun authorizeRealtime(baseUrl: String, secret: String, channel: String?, socketId: String): String {
        val url = (baseUrl.trim().trimEnd('/') + "/api/realtime/authorize").toHttpUrl()
        require(url.isHttps && url.username.isEmpty() && url.password.isEmpty())
        val data = buildJsonObject {
            if (channel != null) put("channel_name", channel)
            put("socket_id", socketId)
        }.toString()
        val request = Request.Builder()
            .url(url)
            .withDeviceAuthorization(secret)
            .post(data.toRequestBody("application/json".toMediaType()))
            .build()
        return client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw RealtimeAuthorizationFailure(response.code)
            response.body?.string()?.takeIf(String::isNotBlank) ?: throw IOException("Missing realtime authorization")
        }
    }

    fun fetch(
        baseUrl: String,
        secret: String,
        timeZone: String = TimeZone.getDefault().id,
    ): ApiResult {
        val url = baseUrl.trim().trimEnd('/') + "/api/kotlin"
        return try {
            val request = Request.Builder()
                .url(url)
                .withDeviceAuthorization(secret)
                .header("x-timezone", timeZone)
                .header("Accept", "application/json")
                .get()
                .build()
            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                decode(response.code, body)
            }
        } catch (e: IOException) {
            ApiResult.Network(e.message ?: "Network error")
        } catch (_: IllegalArgumentException) {
            ApiResult.Network("Серверийн хаяг эсвэл нууц түлхүүрийн форматыг шалгана уу.")
        }
    }

    fun decode(code: Int, body: String): ApiResult {
        if (code == 200) {
            return try {
                val snapshot = LifeJson.decodeFromString(MobileSnapshot.serializer(), body)
                if (snapshot.version != SNAPSHOT_VERSION) {
                    ApiResult.BadVersion(snapshot.version)
                } else {
                    SnapshotMerge.requireVersion(snapshot)
                    ApiResult.Ok(snapshot)
                }
            } catch (e: BadSnapshotVersion) {
                ApiResult.BadVersion(e.version)
            } catch (e: SerializationException) {
                ApiResult.HttpError(code, e.message ?: "Could not read snapshot")
            } catch (e: Exception) {
                ApiResult.HttpError(code, e.message ?: "Could not read snapshot")
            }
        }
        val parsed = runCatching {
            LifeJson.decodeFromString(ErrorBody.serializer(), body).error
        }.getOrNull()
        val message = parsed?.takeIf { it.isNotBlank() } ?: fallbackMessage(code)
        return ApiResult.HttpError(code, message)
    }

    fun decodePusher(raw: String): MobileSnapshot {
        val snapshot = LifeJson.decodeFromString(MobileSnapshot.serializer(), raw)
        SnapshotMerge.requireVersion(snapshot)
        return snapshot
    }

    private fun fallbackMessage(code: Int) = when (code) {
        401 -> "unauthorized"
        503 -> "Server unavailable"
        500 -> "Server error"
        else -> "HTTP $code"
    }
}
