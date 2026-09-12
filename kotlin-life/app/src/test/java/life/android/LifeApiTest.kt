package life.android

import life.android.data.ApiResult
import life.android.data.LifeApi
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LifeApiTest {
    private val api = LifeApi()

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
        assertEquals(60_000.0, snap.spend.selfTax.accrued, 0.0)
        assertEquals("spend", snap.realtime.channel)
        assertEquals("expense-added", snap.realtime.event)
        assertEquals("exp-1", snap.addedExpenses.first().id)
        assertEquals("🍔", snap.spend.categories.first().emoji)
    }
}
