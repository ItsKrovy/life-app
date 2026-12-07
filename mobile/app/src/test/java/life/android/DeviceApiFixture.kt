package life.android

import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import java.io.IOException

internal val fixtureDeviceCredential = "a".repeat(43)

internal fun MockWebServer.deviceOrigin(): String =
    if (BuildConfig.SECURITY_V2) BuildConfig.SECURITY_V2_HUB else url("/").toString()

// Run the real hub-origin and bearer checks before redirecting the test transport
// to the fixture listener. No request from this client leaves MockWebServer.
internal fun MockWebServer.deviceClient(): OkHttpClient =
    OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .addInterceptor { chain ->
            val request = chain.request()
            val origin = deviceOrigin().toHttpUrl()
            if (request.url.scheme != origin.scheme || request.url.host != origin.host ||
                request.url.port != origin.port
            ) throw IOException("Unexpected fixture origin")
            val destination = url("/").newBuilder()
                .encodedPath(request.url.encodedPath)
                .encodedQuery(request.url.encodedQuery)
                .build()
            chain.proceed(request.newBuilder().url(destination).build())
        }.build()

internal fun RecordedRequest.assertDeviceAuthorization() {
    if (BuildConfig.SECURITY_V2) {
        assertEquals("Bearer $fixtureDeviceCredential", getHeader("Authorization"))
        assertNull(getHeader("x-mobile-secret"))
    } else {
        assertEquals(fixtureDeviceCredential, getHeader("x-mobile-secret"))
        assertNull(getHeader("Authorization"))
    }
}
