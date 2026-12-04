package life.security.stage

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL

internal class StageFailure(val status: Int, val code: String) : Exception(code)

internal class StageApi {
    suspend fun request(path: String, body: JSONObject? = null, access: String? = null): JSONObject =
        withContext(Dispatchers.IO) {
            val connection = URL("http://127.0.0.1:8787/api/android/$path").openConnection(Proxy.NO_PROXY) as HttpURLConnection
            try {
                connection.connectTimeout = 5_000
                connection.readTimeout = 10_000
                connection.instanceFollowRedirects = false
                connection.useCaches = false
                if (access != null) connection.setRequestProperty("Authorization", "Bearer $access")
                if (body != null) {
                    connection.requestMethod = "POST"
                    connection.doOutput = true
                    connection.setRequestProperty("Content-Type", "application/json")
                    connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                }
                val status = connection.responseCode
                val source = if (status in 200..299) connection.inputStream else connection.errorStream
                val result = source?.bufferedReader(Charsets.UTF_8)?.use {
                    val data = CharArray(8193)
                    var size = 0
                    while (size < data.size) {
                        val count = it.read(data, size, data.size - size)
                        if (count < 0) break
                        size += count
                    }
                    if (size == data.size) throw StageFailure(status, "invalid_response")
                    JSONObject(String(data, 0, size))
                } ?: throw StageFailure(status, "invalid_response")
                if (status !in 200..299) throw StageFailure(status, result.optString("error", "invalid_response"))
                result
            } finally {
                connection.disconnect()
            }
        }
}
