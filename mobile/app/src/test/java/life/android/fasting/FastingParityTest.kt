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
}
