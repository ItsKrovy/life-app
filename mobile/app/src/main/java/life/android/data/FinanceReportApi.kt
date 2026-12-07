package life.android.data

import kotlinx.serialization.Serializable
import life.android.security.withDeviceAuthorization
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

@Serializable
data class FinanceReportReceipt(val ok: Boolean, val report: FinanceReportStatus)

@Serializable
data class FinanceReportStatus(
    val id: String,
    val deliveryStatus: String,
    val lastError: String? = null,
)

class FinanceReportApi(
    client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(240, TimeUnit.SECONDS)
        .callTimeout(250, TimeUnit.SECONDS)
        .build(),
) {
    private val client = client.newBuilder().followRedirects(false).followSslRedirects(false).build()

    /** Caller retains the same requestId across network errors and process restarts. */
    fun request(baseUrl: String, secret: String, requestId: String, reportId: String? = null): Result<FinanceReportStatus> {
        return runCatching {
            val payload = kotlinx.serialization.json.buildJsonObject {
                put(if (reportId == null) "requestId" else "reportId", kotlinx.serialization.json.JsonPrimitive(reportId ?: requestId))
            }
            val request = Request.Builder()
                .url(baseUrl.trimEnd('/') + if (reportId == null) "/api/reports/request" else "/api/reports/retry")
                .withDeviceAuthorization(secret)
                .post(payload.toString().toRequestBody("application/json".toMediaType()))
                .build()
            client.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    val error = runCatching { LifeJson.decodeFromString(ErrorBody.serializer(), body).error }.getOrNull()
                    throw IOException(error ?: "Санхүүгийн имэйлийг хүсэхгүй байна (HTTP ${response.code})")
                }
                val receipt = LifeJson.decodeFromString(FinanceReportReceipt.serializer(), body)
                if (!receipt.ok) throw IOException("Санхүүгийн имэйлийн хүсэлт хүлээн аваагүй")
                receipt.report
            }
        }
    }
}
