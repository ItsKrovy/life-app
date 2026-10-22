package life.android.fasting

import java.time.Instant
import kotlinx.serialization.json.*
import life.android.data.LifeJson
import org.junit.Assert.*
import org.junit.Test

class FastingParityTest {
    @Test
    fun sharedTimingAndContentFixtures() {
        val cases =
            LifeJson.parseToJsonElement(
                    javaClass.classLoader!!.getResource("fixtures.json")!!.readText()
                )
                .jsonObject
                .getValue("cases")
                .jsonArray
        val catalog =
            LifeJson.decodeFromString(
                FastingCatalog.serializer(),
                javaClass.classLoader!!.getResource("catalog.json")!!.readText(),
            )
        for (raw in cases) {
            val c = raw.jsonObject
            val session =
                LifeJson.decodeFromJsonElement(FastingSession.serializer(), c.getValue("session"))
            val elapsed =
                session.elapsed(
                    Instant.parse(c.getValue("now").jsonPrimitive.content).toEpochMilli()
                )
            val expected = c.getValue("expected").jsonObject
            assertEquals(
                c.getValue("name").jsonPrimitive.content,
                expected.getValue("elapsed").jsonPrimitive.long,
                elapsed,
            )
            assertEquals(expected.getValue("label").jsonPrimitive.content, fastingDuration(elapsed))
            assertEquals(
                expected.getValue("goalReached").jsonPrimitive.boolean,
                elapsed >= session.plannedDurationSeconds,
            )
            assertEquals(
                expected.getValue("guideId").jsonPrimitive.content,
                catalog.current(elapsed).id,
            )
        }
    }

    @Test
    fun goalsNeverImplyEndingAndHistoryUsesTheStartZone() {
        val s = FastingSession("session1", "2026-10-10T20:00:00Z", 3600, null, "Asia/Ulaanbaatar")
        assertEquals("2026-10-11", s.startDate())
        assertNull(s.endedAt)
        assertEquals(7200, s.elapsed(Instant.parse("2026-10-10T22:00:00Z").toEpochMilli()))
    }

    @Test
    fun sharedSettingsKeepAnExplicitNullDefault() {
        assertEquals(JsonNull, fastingSettingsPayload(FastingSettings())["defaultDurationSeconds"])
        assertEquals(
            54000L,
            fastingSettingsPayload(FastingSettings(defaultDurationSeconds = 54000))[
                    "defaultDurationSeconds"]!!
                .jsonPrimitive
                .long,
        )
    }

    @Test
    fun statusTimerContinuesPastTheGoalAndStopsOnlyOnEndOrDeletion() {
        val session = FastingSession("status-session", "2026-10-20T00:00:00Z", 43200, null, "Asia/Ulaanbaatar")
        val now = Instant.parse("2026-10-22T06:00:00.125Z").toEpochMilli()
        val timer = fastingStatusTimer(session, now)!!
        assertEquals(194400125L, timer.elapsedMillis)
        assertEquals("12h 00m", timer.plannedLabel)
        assertNull(fastingStatusTimer(session.copy(endedAt = "2026-10-22T05:00:00Z"), now))
        assertNull(fastingStatusTimer(session.copy(deletedAt = "2026-10-22T05:00:00Z"), now))
        assertNull(fastingStatusTimer(null, now))
        assertNull(fastingStatusTimer(session.copy(startedAt = "invalid"), now))
        assertEquals(0L, fastingStatusTimer(session, Instant.parse("2026-10-19T23:59:00Z").toEpochMilli())!!.elapsedMillis)
    }
}
