package life.android

import life.android.data.ApiResult
import life.android.data.Copy
import life.android.data.LifeApi
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class LifeApiTest {
    private val api = LifeApi()

    @Test
    fun privateChannelAuthorizationUsesTheHubAndItsDeviceCredential() {
        val secret = "a".repeat(43)
        val hub = if (BuildConfig.SECURITY_V2) BuildConfig.SECURITY_V2_HUB else "https://fixture.invalid"
        val body = """{"auth":"fixture:signature"}"""
        val channel = "private-life-documents"
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            assertEquals("${hub}/api/realtime/authorize", request.url.toString())
            assertEquals("POST", request.method)
            assertEquals(
                """{"channel_name":"private-life-documents","socket_id":"123.456"}""",
                Buffer().also { request.body!!.writeTo(it) }.readUtf8(),
            )
            assertEquals(if (BuildConfig.SECURITY_V2) "Bearer $secret" else null, request.header("Authorization"))
            assertEquals(if (BuildConfig.SECURITY_V2) null else secret, request.header("x-mobile-secret"))
            Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
                .code(200).message("OK").body(body.toResponseBody()).build()
        }.build()
        val realtime = LifeApi(client)
        assertEquals(body, realtime.authorizeRealtime(hub, secret, channel, "123.456"))
        assertThrows(IllegalArgumentException::class.java) {
            realtime.authorizeRealtime("http://fixture.invalid", secret, channel, "123.456")
        }
        if (BuildConfig.SECURITY_V2) {
            assertThrows(IllegalArgumentException::class.java) {
                realtime.authorizeRealtime("https://other.invalid", secret, channel, "123.456")
            }
        }
    }

    @Test
    fun parsesUnauthorizedBody() {
        val result = api.decode(401, """{"error":"unauthorized"}""")
        assertTrue(result is ApiResult.HttpError)
        result as ApiResult.HttpError
        assertEquals(401, result.code)
        assertEquals("unauthorized", result.message)
        assertTrue(result.unauthorized)
    }

    @Test
    fun parses503WithServerMessage() {
        val result = api.decode(503, """{"error":"MOBILE_SECRET not set"}""")
        assertTrue(result is ApiResult.HttpError)
        result as ApiResult.HttpError
        assertEquals(503, result.code)
        assertEquals("MOBILE_SECRET not set", result.message)
        assertTrue(result.serverDown)
    }

    @Test
    fun databaseNotConfigured() {
        val result = api.decode(503, """{"error":"Database not configured"}""")
        assertEquals("Database not configured", (result as ApiResult.HttpError).message)
    }

    @Test
    fun snapshotVersionMismatch() {
        val body = """
            {
              "ok": true,
              "version": 9,
              "generatedAt": "2026-08-16T12:00:00.000Z",
              "currency": "MNT",
              "spend": { "todayTotal": 0, "expenses": [] },
              "realtime": { "enabled": false, "channel": "spend", "event": "expense-added" }
            }
        """.trimIndent()
        val result = api.decode(200, body)
        assertTrue(result is ApiResult.BadVersion)
        assertEquals(9, (result as ApiResult.BadVersion).version)
    }

    @Test
    fun happyPathSnapshot() {
        val body = """
            {
              "ok": true,
              "version": 1,
              "generatedAt": "2026-08-16T12:00:00.000Z",
              "currency": "MNT",
              "spend": {
                "todayTotal": 400000,
                "weekTotal": 400000,
                "monthTotal": 400000,
                "hasHardLimit": true,
                "dailyLimit": 32258,
                "canSpend": 12000,
                "muteWarnings": false,
                "survival": {
                  "status": "active",
                  "daysLeft": 16,
                  "remaining": 600000,
                  "dailySurvival": 37500,
                  "spendable": 1000000,
                  "spentThisCycle": 400000
                },
                "leftover": { "amount": 12000, "expected": 412000, "spent": 400000, "daysElapsed": 16, "dailyPlan": 32258 },
                "selfTax": { "accrued": 60000, "rate": 15 },
                "expenses": [{
                  "id": "exp-1",
                  "amount": 400000,
                  "category": "food",
                  "note": "lunch",
                  "date": "2026-08-16",
                  "createdAt": "2026-08-16T03:00:00.000Z"
                }],
                "addedExpenses": [],
                "categories": [{ "id": "food", "label": "Food & Drink", "emoji": "🍔", "color": "#f97316" }]
              },
              "addedExpenses": [{
                "id": "exp-1",
                "amount": 400000,
                "category": "food",
                "note": "lunch",
                "date": "2026-08-16",
                "createdAt": "2026-08-16T03:00:00.000Z"
              }],
              "realtime": {
                "enabled": true,
                "key": "public-key",
                "cluster": "ap4",
                "channel": "spend",
                "event": "expense-added"
              }
            }
        """.trimIndent()
        val result = api.decode(200, body)
        assertTrue(result is ApiResult.Ok)
        val snap = (result as ApiResult.Ok).snapshot
        assertEquals(400_000.0, snap.spend.todayTotal, 0.0)
        assertEquals("active", snap.spend.survival.status)
        assertEquals(16, snap.spend.survival.daysLeft)
        assertEquals(null, snap.spend.survival.usage)
        assertEquals("spend", snap.realtime.channel)
        assertEquals("expense-added", snap.realtime.event)
        assertEquals("exp-1", snap.addedExpenses.first().id)
        assertEquals("🍔", snap.spend.categories.first().emoji)
    }

    @Test
    fun usageKeepsPaymentsSeparateFromSpendingAndUsesTheServerPercentage() {
        val result = api.decode(200, """
            {"ok":true,"version":1,"generatedAt":"2026-12-15T00:00:00Z","currency":"MNT",
             "spend":{"survival":{"status":"active","remaining":26500,"spentThisCycle":0,
             "usage":{"spent":190000,"savings":100000,"loanPayments":143500.25,"bills":0,
                      "used":433500.25,"total":460000.25,"percent":94}}}}
        """.trimIndent()) as ApiResult.Ok
        val usage = result.snapshot.spend.survival.usage!!
        assertEquals(94, usage.percent)
        assertEquals(190000.0, usage.spent, 0.0)
        assertEquals(433500.25, usage.used, 0.0)
        assertEquals("Зээлийн төлөлт ₮143,500.25 · Хуримтлал ₮100,000", Copy.usageDetails(usage, "MNT"))
    }
}
