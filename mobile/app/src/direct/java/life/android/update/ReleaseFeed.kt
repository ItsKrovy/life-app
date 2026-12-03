package life.android.update

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.TimeUnit

@Serializable
internal data class AndroidRelease(
    val schema: Int,
    val versionName: String,
    val versionCode: Int,
    val size: Long,
    val sha256: String,
) {
    val path get() = "packages/$versionCode/$sha256/Life-$versionName.apk"

    companion object {
        private val format = Json { ignoreUnknownKeys = true }
        private val versionPattern = Regex("""(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})""")
        private val digestPattern = Regex("[a-f0-9]{64}")

        fun parse(json: String): AndroidRelease = format.decodeFromString<AndroidRelease>(json).also {
            require(it.schema == 1 && versionPattern.matches(it.versionName))
            require(it.versionCode in 1..2_100_000_000 && it.size in 1..100_000_000)
            require(digestPattern.matches(it.sha256))
        }
    }
}

internal class ReleaseFeed {
    private val base = "https://download.glpzghoo.space/android/".toHttpUrl()
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .callTimeout(2, TimeUnit.MINUTES)
        .addInterceptor { chain ->
            chain.proceed(chain.request().newBuilder().header("User-Agent", "Life-Android/1.0").build())
        }
        .build()

    fun latest(): AndroidRelease? {
        val url = base.newBuilder().addPathSegment("latest.json").addQueryParameter("check", UUID.randomUUID().toString()).build()
        val request = Request.Builder().url(url).header("Cache-Control", "no-cache").build()
        client.newCall(request).execute().use { response ->
            if (response.code == 404) return null
            val body = response.body
            if (!response.isSuccessful || body == null) throw IOException("Android release returned HTTP ${response.code}")
            val source = body.source()
            require(!source.request(4097)) { "Android release manifest is too large" }
            return AndroidRelease.parse(source.readUtf8())
        }
    }

    fun download(release: AndroidRelease, destination: File) {
        val url = checkNotNull(base.resolve(release.path))
        val request = Request.Builder().url(url).build()
        client.newCall(request).execute().use { response ->
            val body = response.body
            if (!response.isSuccessful || body == null) throw IOException("APK returned HTTP ${response.code}")
            val declaredSize = body.contentLength()
            require(declaredSize == -1L || declaredSize == release.size) { "Unexpected APK length" }
            val digest = MessageDigest.getInstance("SHA-256")
            var size = 0L
            body.byteStream().use { input ->
                destination.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        size += count
                        require(size <= release.size) { "APK is larger than its manifest" }
                        digest.update(buffer, 0, count)
                        output.write(buffer, 0, count)
                    }
                }
            }
            require(size == release.size && digest.digest().joinToString("") { "%02x".format(it) } == release.sha256) {
                "APK does not match the release manifest"
            }
        }
    }
}
