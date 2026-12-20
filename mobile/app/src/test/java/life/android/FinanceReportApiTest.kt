package life.android

import life.android.data.FinanceReportApi
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.*
import org.junit.Test

class FinanceReportApiTest {
    @Test fun requestAndRetryRetainIdentityAndMobileAuthentication() {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setBody("""{"ok":true,"report":{"id":"report-123","deliveryStatus":"accepted","period":{}}}"""))
            val api = FinanceReportApi(server.deviceClient())
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertTrue(api.request(server.deviceOrigin(), fixtureDeviceCredential, "stable-request-123").isFailure)
                assertTrue(api.request(server.deviceOrigin(), fixtureDeviceCredential, "stable-request-123", "report-123").isFailure)
                assertEquals(0, server.requestCount)
                return
            }
            val result = api.request(server.deviceOrigin(), fixtureDeviceCredential, "stable-request-123").getOrThrow()
            assertEquals("accepted", result.deliveryStatus)
            val request = server.takeRequest()
            assertEquals("/api/reports/request", request.path)
            request.assertDeviceAuthorization()
            assertEquals("POST", request.method)
            assertEquals("""{"requestId":"stable-request-123"}""", request.body.readUtf8())
            server.enqueue(MockResponse().setBody("""{"ok":true,"report":{"id":"report-123","deliveryStatus":"delivered"}}"""))
            api.request(server.deviceOrigin(), fixtureDeviceCredential, "stable-request-123", result.id).getOrThrow()
            val retry = server.takeRequest()
            assertEquals("/api/reports/retry", retry.path)
            assertEquals("""{"reportId":"report-123"}""", retry.body.readUtf8())
        }
    }

    @Test fun configuredBackendErrorsAreVisible() {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(503).setBody("""{"error":"Finance email setup is incomplete."}"""))
            val result = FinanceReportApi(server.deviceClient()).request(server.deviceOrigin(), fixtureDeviceCredential, "stable-request-123")
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertTrue(result.isFailure)
                assertEquals(0, server.requestCount)
            } else assertEquals("Finance email setup is incomplete.", result.exceptionOrNull()?.message)
        }
    }

    @Test fun redirectCannotForwardTheDeviceCredential() {
        MockWebServer().use { server ->
            MockWebServer().use { unrelated ->
                server.enqueue(MockResponse().setResponseCode(307).setHeader("Location", unrelated.url("/")))
                val api = FinanceReportApi(server.deviceClient().newBuilder().followRedirects(true).build())
                assertTrue(api.request(server.deviceOrigin(), fixtureDeviceCredential, "stable-request-123").isFailure)
                if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) assertEquals(0, server.requestCount)
                else server.takeRequest().assertDeviceAuthorization()
                assertEquals(0, unrelated.requestCount)
            }
        }
    }
}
