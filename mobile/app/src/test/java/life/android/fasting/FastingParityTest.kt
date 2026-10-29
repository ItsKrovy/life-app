package life.android.fasting

import java.time.Instant
import kotlinx.serialization.json.*
import life.android.data.LifeJson
import org.junit.Assert.*
import org.junit.Test

class FastingParityTest {
    @Test
    fun recoverySkipsUnchangedDocumentsButNeverSkipsPendingCommands() {
        val local = FastingVersion("generation-one", 7)
        assertFalse(fastingNeedsRefresh(local, local.copy(), pending = false))
        assertTrue(fastingNeedsRefresh(local, local.copy(revision = 8), pending = false))
        assertTrue(fastingNeedsRefresh(local, FastingVersion("generation-two", 1), pending = false))
        assertTrue(fastingNeedsRefresh(local, null, pending = false))
        assertTrue(fastingNeedsRefresh(local, local, pending = true))
        assertFalse(fastingNeedsRefresh(null, local, pending = false))
        assertTrue(fastingNeedsRefresh(null, local, pending = true))
    }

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
        assertEquals(
            catalog.timeline().map { it.deliveryCheckpointMinutes }.filter { it > 0 },
            fastingReadingCheckpointMinutes,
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
                session.plannedDurationSeconds?.let { elapsed >= it } ?: false,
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
    fun marathonTracksElapsedTimeWithoutAPlannedEnd() {
        val session =
            LifeJson.decodeFromString(
                FastingSession.serializer(),
                """
                {"id":"marathon-session","startedAt":"2026-10-20T00:00:00Z","plannedDurationSeconds":null,"startTimeZone":"Asia/Ulaanbaatar"}
                """
                    .trimIndent(),
            )
        val start = Instant.parse(session.startedAt).toEpochMilli()
        assertNull(session.plannedEnd())
        assertEquals(
            session,
            LifeJson.decodeFromString(
                FastingSession.serializer(),
                LifeJson.encodeToString(FastingSession.serializer(), session),
            ),
        )
        assertEquals("00:00:00", fastingCountdown(session, start))
        assertEquals("00:00:00", fastingCountdown(session, start + 59999))
        assertEquals("00:00:01", fastingCountdown(session, start + 60000))
        assertEquals("01:06:00", fastingCountdown(session, start + 108000000))
        assertNull(session.endedAt)
        assertNull(fastingCountdown(session.copy(endedAt = "2026-10-21T06:00:00Z"), start))
    }

    @Test
    fun countdownRoundsUpMinutesAndClampsAtTheGoalWithoutEndingTheSession() {
        val session =
            FastingSession(
                "status-session",
                "2026-10-20T00:00:00Z",
                108000,
                null,
                "Asia/Ulaanbaatar",
            )
        val start = Instant.parse(session.startedAt).toEpochMilli()
        assertEquals("01:06:00", fastingCountdown(session, start))
        assertEquals("01:06:00", fastingCountdown(session, start + 59999))
        assertEquals("01:05:59", fastingCountdown(session, start + 60000))
        assertEquals("00:00:01", fastingCountdown(session, session.plannedEnd()!! - 1))
        assertEquals("00:00:00", fastingCountdown(session, session.plannedEnd()!!))
        assertEquals("00:00:00", fastingCountdown(session, session.plannedEnd()!! + 86400000))
        assertNull(session.endedAt)
        assertNull(fastingCountdown(session.copy(endedAt = "2026-10-21T06:00:00Z"), start))
        assertNull(fastingCountdown(session.copy(deletedAt = "2026-10-21T06:00:00Z"), start))
        assertNull(fastingCountdown(null, start))
        assertNull(fastingCountdown(session.copy(startedAt = "invalid"), start))
    }
}
