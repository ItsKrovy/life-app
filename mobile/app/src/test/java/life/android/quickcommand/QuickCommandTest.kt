package life.android.quickcommand

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import life.android.assertDeviceAuthorization
import life.android.data.LifeJson
import life.android.deviceClient
import life.android.deviceOrigin
import life.android.fixtureDeviceCredential
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

class QuickCommandTest {
    @Test fun commandsRetainOriginalTextButRejectCredentialsAndInvalidInput() {
        val text = "  00 - 12500 food Lunch with friends  "
        val credentials = listOf("configured-mobile-secret", "configured-sms-secret")
        assertEquals(text, sanitizeReply(text, credentials))
        assertNull(sanitizeReply("00 12500 food configured-mobile-secret", credentials))
        assertNull(sanitizeReply("note configured-sms-secret", credentials))
        assertNull(sanitizeReply("note x-mobile-secret: another-secret", credentials))
        assertNull(sanitizeReply("note Bearer another-secret", credentials))
        assertNull(sanitizeReply(" ", credentials))
        assertNull(sanitizeReply("help\u0000", credentials))
        assertNull(sanitizeReply("x".repeat(MAX_COMMAND_LENGTH + 1), credentials))
    }

    @Test fun notificationReceiverRequiresAnUnlockedDeviceRegardlessOfPreference() {
        assertFalse(canReceiveReply(deviceLocked = true, keyguardShowing = true, allowLocked = true))
        assertFalse(canReceiveReply(deviceLocked = true, keyguardShowing = false, allowLocked = true))
        assertFalse(canReceiveReply(deviceLocked = false, keyguardShowing = true, allowLocked = false))
        assertTrue(canReceiveReply(deviceLocked = false, keyguardShowing = true, allowLocked = true))
        assertTrue(canReceiveReply(deviceLocked = false, keyguardShowing = false, allowLocked = false))
    }

    @Test fun offlineOutboxSurvivesProcessRestartAcrossMidnightAndBoundsHistory() {
        val original = entry()
        val obsolete = entry("b".repeat(32), submittedAt = "2026-08-01T15:55:00Z", status = "completed")
        val current = QuickCommandDisk("https://life.example", queue = listOf(obsolete, original))
        val roundTrip = LifeJson.decodeFromString(QuickCommandDisk.serializer(),
            LifeJson.encodeToString(QuickCommandDisk.serializer(), current))
        val retryAt = Instant.parse("2026-12-03T16:05:00Z")
        assertEquals(current, roundTrip)
        assertEquals(listOf(original), roundTrip.retain(retryAt).queue)
        val zone = ZoneId.of(original.timezone)
        assertEquals("2026-12-03", Instant.parse(original.history.submittedAt).atZone(zone).toLocalDate().toString())
        assertEquals("2026-12-04", retryAt.atZone(zone).toLocalDate().toString())
        assertNotEquals(original.history.operationId, operationId())
    }

    @Test fun transientRetrySendsTheSameIdTextTimestampAndTimezone() = runTest {
        MockWebServer().use { server ->
            server.enqueue(reply(503, """{"version":1,"ok":false,"message":"Temporary outage"}"""))
            server.enqueue(reply(200, """{"version":1,"ok":true,"code":"00","message":"Expense recorded",
                "operationId":"${"a".repeat(32)}","executedAt":"2026-12-03T16:05:00Z"}"""))
            val api = QuickCommandApi(server.deviceClient())
            val account = account(server)
            if (life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertTrue(api.submit(account, entry()) is Delivery.Rejected)
                assertTrue(api.inbox(account, null, null) is ApiRead.Error)
                assertEquals(0, server.requestCount)
                return@use
            }
            val queued = entry()
            assertTrue(api.submit(account, queued) is Delivery.Transient)
            assertEquals(Delivery.Accepted("Expense recorded", "00", "2026-12-03T16:05:00Z"), api.submit(account, queued))
            val first = server.takeRequest()
            val second = server.takeRequest()
            assertEquals("/api/kotlin?module=quick-command", first.path)
            assertEquals("POST", first.method)
            first.assertDeviceAuthorization()
            assertEquals("Asia/Ulaanbaatar", first.getHeader("x-timezone"))
            val body = first.body.readUtf8()
            assertEquals(body, second.body.readUtf8())
            assertFalse(body.contains(fixtureDeviceCredential))
            val json = LifeJson.parseToJsonElement(body).jsonObject
            assertEquals(queued.history.operationId, json["operationId"]?.jsonPrimitive?.content)
            assertEquals(queued.history.submittedAt, json["submittedAt"]?.jsonPrimitive?.content)
            assertEquals(queued.history.command, json["command"]?.jsonPrimitive?.content)
        }
    }

    @Test fun badArgumentsArePermanentAndLostResponseRemainsRetryable() = runTest {
        MockWebServer().use { server ->
            server.enqueue(reply(409, """{"version":1,"ok":false,"code":"01","message":"Reading already exists"}"""))
            server.enqueue(reply(200, """{"version":1,"ok":true,"operationId":"different"}"""))
            val api = QuickCommandApi(server.deviceClient())
            val account = account(server)
            if (life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertTrue(api.submit(account, entry()) is Delivery.Rejected)
                assertTrue(api.inbox(account, null, null) is ApiRead.Error)
                assertEquals(0, server.requestCount)
                return@use
            }
            assertEquals(Delivery.Rejected("Reading already exists", "01", null), api.submit(account, entry()))
            assertTrue(api.submit(account, entry()) is Delivery.Transient)
        }
    }

    @Test fun removedCommandsCannotBeSentAndHelpOmitsThem() = runTest {
        MockWebServer().use { server ->
            val api = QuickCommandApi(server.deviceClient())
            val account = account(server)
            if (life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertTrue(api.submit(account, entry()) is Delivery.Rejected)
                assertTrue(api.inbox(account, null, null) is ApiRead.Error)
                assertEquals(0, server.requestCount)
                return@use
            }
            val queued = entry()
            for (command in listOf("  10 85", "GRADE-17/20", "fast  start 16", "06 end", "09 Inception", "movie Inception")) {
                val retired = queued.copy(history = queued.history.copy(command = command))
                assertEquals(Delivery.Rejected(RETIRED_COMMAND_MESSAGE, null, null), api.submit(account, retired))
            }
            assertEquals(0, server.requestCount)

            server.enqueue(reply(200, """{"version":1,"ok":true,"code":"99","operationId":"${queued.history.operationId}",
                "message":"00 expense · 10 grade","data":{"commands":[
                {"code":"00","name":"Expense","aliases":["expense"],"usage":"00 <amount>"},
                {"code":"10","name":"Grade","aliases":["grade"],"usage":"10 <score>"}]}}"""))
            val help = queued.copy(history = queued.history.copy(command = "help"))
            assertEquals(Delivery.Accepted("00 expense", "99", null), api.submit(account, help))
        }
    }

    @Test fun logoutAndServerSwitchInvalidateDispatchAndDisallowCredentialRedirects() = runTest {
        MockWebServer().use { server ->
            val api = QuickCommandApi(server.deviceClient())
            val current = account(server)
            assertFalse(current.matches(CommandAccount("another-session", current.baseUrl, current.secret)))
            assertFalse(current.matches(CommandAccount(current.sessionId, "https://other.example", current.secret)))
            assertFalse(current.matches(null))
            val invalidated = api.submit(current, entry(), dispatch = { _, _ -> false })
            assertTrue(invalidated is Delivery.Rejected)
            assertEquals(0, server.requestCount)

            MockWebServer().use { redirected ->
                server.enqueue(MockResponse().setResponseCode(307).setHeader("Location", redirected.url("/")))
                assertTrue(api.submit(current, entry()) is Delivery.Rejected)
                assertEquals(0, redirected.requestCount)
            }
        }
    }

    @Test fun oldServerSnapshotCannotEnableTheCommandSurface() = runTest {
        MockWebServer().use { server ->
            server.enqueue(reply(200, """{"version":1,"ok":true,"spend":{}}"""))
            assertTrue(QuickCommandApi(server.deviceClient()).catalog(account(server)) is ApiRead.Error)
        }
    }

    @Test fun inboxReadsAndActionsUseTypedAuthenticatedTransport() = runTest {
        MockWebServer().use { server ->
            server.enqueue(reply(200, """{"version":1,"messages":[],"unreadCount":2,"reminder":{"enabled":false,"hours":6},
                "modules":["spend"],"nextCursor":"next-page"}"""))
            server.enqueue(reply(200, """{"version":1,"ok":true}"""))
            server.enqueue(reply(200, """{"version":1,"ok":true}"""))
            val api = QuickCommandApi(server.deviceClient())
            val account = account(server)
            if (life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertTrue(api.submit(account, entry()) is Delivery.Rejected)
                assertTrue(api.inbox(account, null, null) is ApiRead.Error)
                assertEquals(0, server.requestCount)
                return@use
            }
            val inbox = api.inbox(account, "spend", "warning", "prior")
            assertTrue(inbox is ApiRead.Ok<InboxPage>)
            assertEquals(2, (inbox as ApiRead.Ok).value.unreadCount)
            assertEquals(listOf("spend"), inbox.value.modules)
            assertEquals("next-page", inbox.value.nextCursor)
            assertEquals("/api/kotlin?module=life-inbox&messageModule=spend&severity=warning&cursor=prior", server.takeRequest().path)
            assertTrue(api.mutate(account, InboxMutation("read", messageId = "message", read = false)) is Delivery.Accepted)
            val mark = LifeJson.parseToJsonElement(server.takeRequest().body.readUtf8()).jsonObject
            assertEquals("read", mark["kind"]?.jsonPrimitive?.content)
            assertEquals("false", mark["read"]?.jsonPrimitive?.content)

            val action = entry().copy(actionMessageId = "message")
            assertTrue(api.submit(account, action) is Delivery.Accepted)
            val request = server.takeRequest()
            assertEquals("/api/kotlin?module=life-inbox", request.path)
            val body = LifeJson.parseToJsonElement(request.body.readUtf8()).jsonObject
            assertEquals("enable-tracking", body["action"]?.jsonPrimitive?.content)
            assertEquals(action.history.operationId, body["operationId"]?.jsonPrimitive?.content)
            assertNull(body["command"])
        }
    }

    private fun account(server: MockWebServer) =
        CommandAccount("active-session", server.deviceOrigin(), fixtureDeviceCredential)

    private fun entry(id: String = "a".repeat(32), submittedAt: String = "2026-12-03T15:55:00Z", status: String = "pending") =
        QueuedCommand(CommandHistoryEntry(id, "00 12500 food Lunch", submittedAt = submittedAt,
            source = "android-notification", status = status), "Asia/Ulaanbaatar")

    private fun reply(code: Int, body: String) = MockResponse().setResponseCode(code)
        .setHeader("Content-Type", "application/json").setBody(body)
}
