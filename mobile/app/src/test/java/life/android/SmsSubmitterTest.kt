package life.android

import life.android.data.SmsPayload
import life.android.data.SmsSubmitter
import life.android.data.smsPayloadOrNull
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.TimeUnit

class SmsSubmitterTest {

    @Test
    fun invalidServerUrlReturnsFailureInsteadOfCrashingRelay() {
        val result = SmsSubmitter().submit(
            baseUrl = "invalid server",
            smsSecret = "s",
            payload = SmsPayload("a", "a", "m", "t"),
        )
        if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) assertEquals(403, (result as SmsSubmitter.Result.Rejected).code)
        else assertTrue(result is SmsSubmitter.Result.Network)
    }

    @Test
    fun stalledUploadReturnsNetworkFailureForBackgroundRetry() {
        val server = MockWebServer()
        server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE))
        server.start()
        try {
            val client = OkHttpClient.Builder()
                .callTimeout(500, TimeUnit.MILLISECONDS)
                .build()
            val result = SmsSubmitter(client).submit(
                baseUrl = server.url("/").toString(),
                smsSecret = "s",
                payload = SmsPayload("a", "a", "m", "t"),
            )
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertEquals(403, (result as SmsSubmitter.Result.Rejected).code)
                assertEquals(0, server.requestCount)
                return
            }
            assertTrue(result is SmsSubmitter.Result.Network)
            assertEquals("/api", server.takeRequest(1, TimeUnit.SECONDS)?.path)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun payloadJoinsMultipartAndRejectsBlank() {
        val payload = smsPayloadOrNull(
            "4336",
            listOf("Received ", "debit"),
            1_700_000_000_000L,
        )
        assertEquals("4336", payload!!.sender)
        assertEquals("4336", payload.number)
        assertEquals("Received debit", payload.message)
        assertTrue(payload.timestamp.endsWith("Z"))

        assertNull(smsPayloadOrNull(null, listOf("x"), 0L))
        assertNull(smsPayloadOrNull("  ", listOf("x"), 0L))
        assertNull(smsPayloadOrNull("4336", listOf("", null, "  "), 0L))
    }

    @Test
    fun postsPayloadWithSecretHeader() {
        val server = MockWebServer()
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"ok":true,"duplicate":false}"""),
        )
        server.start()
        try {
            val url = server.url("/").toString().trimEnd('/')
            val result = SmsSubmitter().submit(
                baseUrl = url,
                smsSecret = "s3cret",
                payload = SmsPayload("4336", "4336", "Debit 1000", "2026-09-08T00:00:00Z"),
            )
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertEquals(403, (result as SmsSubmitter.Result.Rejected).code)
                assertEquals(0, server.requestCount)
                return
            }
            assertTrue(result is SmsSubmitter.Result.Accepted)
            result as SmsSubmitter.Result.Accepted
            assertEquals(false, result.duplicate)
            assertNull(result.skipped)

            val request = server.takeRequest()
            assertEquals("/api", request.path)
            assertEquals("s3cret", request.getHeader("x-sms-secret"))
            assertNull(request.getHeader("x-mobile-secret"))
            val body = request.body.readUtf8()
            assertTrue(body.contains(""""sender":"4336""""))
            assertTrue(body.contains(""""number":"4336""""))
            assertTrue(body.contains(""""message":"Debit 1000""""))
            assertTrue(body.contains(""""timestamp":"2026-09-08T00:00:00Z""""))
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun postsPayloadWithDeviceAuthorizationToKotlin() {
        val server = MockWebServer()
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"ok":true,"duplicate":false,"skipped":"credit"}"""),
        )
        server.start()
        try {
            val result = SmsSubmitter(server.deviceClient()).submitAsMobile(
                baseUrl = server.deviceOrigin(),
                mobileSecret = fixtureDeviceCredential,
                payload = SmsPayload("GOLOMT", "GOLOMT", "credited", "2026-09-08T00:00:00Z"),
            )
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertEquals(403, (result as SmsSubmitter.Result.Rejected).code)
                assertEquals(0, server.requestCount)
                return
            }
            assertTrue(result is SmsSubmitter.Result.Accepted)
            result as SmsSubmitter.Result.Accepted
            assertEquals("credit", result.skipped)

            val request = server.takeRequest()
            assertEquals("/api/kotlin", request.path)
            request.assertDeviceAuthorization()
            assertNull(request.getHeader("x-sms-secret"))
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun marksDuplicateAndSkipped() {
        val server = MockWebServer()
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"ok":true,"duplicate":true,"skipped":"not_debit"}"""),
        )
        server.start()
        try {
            val url = server.url("/").toString().trimEnd('/')
            val result = SmsSubmitter().submit(
                baseUrl = url,
                smsSecret = "s",
                payload = SmsPayload("a", "a", "m", "t"),
            )
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertEquals(403, (result as SmsSubmitter.Result.Rejected).code)
                assertEquals(0, server.requestCount)
                return
            }
            result as SmsSubmitter.Result.Accepted
            assertEquals(true, result.duplicate)
            assertEquals("not_debit", result.skipped)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun backgroundDeviceRelayRequiresAnAcknowledgement() {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("<html></html>"))
            server.enqueue(MockResponse().setResponseCode(503))
            server.enqueue(MockResponse().setBody("""{"ok":true,"duplicate":true}"""))
            val relay = SmsSubmitter(server.deviceClient())
            val baseUrl = server.deviceOrigin()
            val payload = SmsPayload("4336", "4336", "fictional debit", "2026-09-08T00:00:00Z")

            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertEquals(403, (relay.relayAsDevice(baseUrl, fixtureDeviceCredential, payload) as SmsSubmitter.Result.Rejected).code)
                assertEquals(0, server.requestCount)
                return
            }
            assertTrue(relay.relayAsDevice(baseUrl, fixtureDeviceCredential, payload) is SmsSubmitter.Result.Network)
            assertEquals(503, (relay.relayAsDevice(baseUrl, fixtureDeviceCredential, payload) as SmsSubmitter.Result.Rejected).code)
            assertEquals(SmsSubmitter.Result.Accepted(true, null), relay.relayAsDevice(baseUrl, fixtureDeviceCredential, payload))
            repeat(3) {
                val request = server.takeRequest()
                assertEquals("/api/kotlin?module=sms-relay", request.path)
                request.assertDeviceAuthorization()
                assertNull(request.getHeader("x-sms-secret"))
            }
        }
    }

    @Test
    fun rejectsUnauthorized() {
        val server = MockWebServer()
        server.enqueue(
            MockResponse()
                .setResponseCode(401)
                .setBody("""{"error":"unauthorized"}"""),
        )
        server.start()
        try {
            val url = server.url("/").toString().trimEnd('/')
            val result = SmsSubmitter().submit(
                baseUrl = url,
                smsSecret = "wrong",
                payload = SmsPayload("a", "a", "m", "t"),
            )
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertEquals(403, (result as SmsSubmitter.Result.Rejected).code)
                assertEquals(0, server.requestCount)
                return
            }
            result as SmsSubmitter.Result.Rejected
            assertEquals(401, result.code)
            assertEquals("unauthorized", result.message)
        } finally {
            server.shutdown()
        }
    }
}
