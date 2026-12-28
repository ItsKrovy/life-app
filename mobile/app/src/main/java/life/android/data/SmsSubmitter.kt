package life.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import life.android.security.withDeviceAuthorization
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.time.Instant
import java.util.concurrent.TimeUnit

@Serializable
data class SmsPayload(
    val sender: String,
    val number: String,
    val message: String,
    val timestamp: String,
    val bankSwitchId: String? = null,
    val bankSwitchCorrectionId: String? = null,
)

@Serializable
private data class SmsServerResponse(
    val ok: Boolean = false,
    val duplicate: Boolean = false,
    val skipped: String? = null,
)

fun smsPayloadOrNull(
    sender: String?,
    parts: List<String?>,
    timestampMillis: Long,
): SmsPayload? {
    val from = sender?.trim().orEmpty().takeIf { it.isNotBlank() } ?: return null
    val body = parts.joinToString("") { it.orEmpty() }.trim()
    if (body.isBlank()) return null
    return SmsPayload(
        sender = from,
        number = from,
        message = body,
        timestamp = Instant.ofEpochMilli(timestampMillis).toString(),
    )
}

class SmsSubmitter(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .followRedirects(false)
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .callTimeout(20, TimeUnit.SECONDS)
        .build(),
) {
    enum class CredentialStatus { Unchecked, Checking, Valid, Rejected, Unavailable, Unsupported }

    fun checkCredential(baseUrl: String, secret: String): CredentialStatus {
        return try {
            val request = Request.Builder().url("$baseUrl/api")
                .header("x-sms-secret", secret).head().build()
            client.newCall(request).execute().use { response ->
                if (response.header("X-Life-Sms-Check") != "1") {
                    if (response.code >= 500) CredentialStatus.Unavailable else CredentialStatus.Unsupported
                } else when (response.code) {
                    204 -> CredentialStatus.Valid
                    401 -> CredentialStatus.Rejected
                    else -> CredentialStatus.Unavailable
                }
            }
        } catch (_: IOException) {
            CredentialStatus.Unavailable
        } catch (_: IllegalArgumentException) {
            CredentialStatus.Unavailable
        }
    }
    sealed class Result {
        data class Accepted(val duplicate: Boolean, val skipped: String?) : Result()
        data class Rejected(val code: Int, val message: String) : Result()
        data class Network(val message: String) : Result()
    }

    fun submit(baseUrl: String, smsSecret: String, payload: SmsPayload): Result =
        post(baseUrl, "/api", smsSecret, payload, mobile = false)

    fun submitAsMobile(baseUrl: String, mobileSecret: String, payload: SmsPayload): Result =
        post(baseUrl, "/api/kotlin", mobileSecret, payload, mobile = true)

    fun relayAsDevice(baseUrl: String, access: String, payload: SmsPayload): Result =
        post(baseUrl, "/api/kotlin?module=sms-relay", access, payload, mobile = true)

    private fun post(
        baseUrl: String,
        path: String,
        secret: String,
        payload: SmsPayload,
        mobile: Boolean,
    ): Result {
        val url = baseUrl.trim().trimEnd('/') + path
        val body = try {
            LifeJson.encodeToString(SmsPayload.serializer(), payload)
                .toRequestBody(JSON)
        } catch (e: SerializationException) {
            return Result.Network(e.message ?: "SMS кодлож чадаагүй")
        }
        return try {
            val request = Request.Builder()
                .url(url)
                .apply { if (mobile) withDeviceAuthorization(secret) else header("x-sms-secret", secret) }
                .header("Accept", "application/json")
                .post(body)
                .build()
            client.newCall(request).execute().use { response ->
                val raw = response.body?.string().orEmpty()
                val code = response.code
                if (code == 200) {
                    val parsed = runCatching {
                        LifeJson.decodeFromString(SmsServerResponse.serializer(), raw)
                    }.getOrNull()
                    if (parsed?.ok == true || parsed?.duplicate == true) {
                        Result.Accepted(parsed.duplicate, parsed.skipped)
                    } else if (parsed?.skipped != null) {
                        Result.Rejected(422, "SMS was skipped")
                    } else {
                        Result.Network("SMS acknowledgement missing")
                    }
                } else {
                    val message = runCatching {
                        LifeJson.decodeFromString(ErrorBody.serializer(), raw).error
                    }.getOrNull()?.takeIf { it.isNotBlank() } ?: "HTTP $code"
                    Result.Rejected(code, message)
                }
            }
        } catch (e: IOException) {
            Result.Network(e.message ?: "Сүлжээний алдаа")
        } catch (e: IllegalArgumentException) {
            Result.Network(e.message ?: "Серверийн URL буруу байна")
        }
    }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()
    }
}
