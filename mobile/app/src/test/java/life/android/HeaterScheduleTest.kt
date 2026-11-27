package life.android

import life.android.data.*
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class HeaterScheduleTest {
    private val start = Instant.parse("2026-09-28T15:45:00Z")
    private val schedule = HeaterSchedule(mode = "repeat", startsAt = start.toString())
    @Test fun boundariesAndCountdown() {
        assertEquals("Халаагуур асаалттай", schedule.status(start))
        assertEquals("Халаагуур асаалттай", schedule.status(start.plusSeconds(1799)))
        assertEquals("150 минутын дараа халаагуур асна", schedule.status(start.plusSeconds(1800)))
        assertEquals("20 минутын дараа халаагуур асна", schedule.status(start.plusSeconds(160 * 60)))
        assertEquals("Халаагуур асаалттай", schedule.status(start.plusSeconds(180 * 60)))
        assertEquals("1 минутын дараа халаагуур асна", schedule.status(start.minusSeconds(1)))
    }
    @Test fun irregularDailyToggleRanges() {
        val daily = HeaterSchedule(periods = listOf(HeaterPeriod("23:45", "00:15"), HeaterPeriod("00:00", "00:30"), HeaterPeriod("07:10", "08:05")))
        assertEquals("Халаагуур асаалттай", daily.status(Instant.parse("2026-09-28T16:15:00Z")))
        assertEquals("20 минутын дараа халаагуур асна", daily.status(Instant.parse("2026-09-28T22:50:00Z")))
        assertEquals("Халаагуур асаалттай", daily.status(Instant.parse("2026-09-28T23:10:00Z")))
    }
    @Test fun pausedAndUnconfigured() {
        assertEquals("Халаагуурын хуваарь түр зогссон", schedule.copy(enabled = false).status(start))
        assertEquals("Халаагуурын эхлэх цагийг тохируулна уу", HeaterSchedule(mode = "repeat").status(start))
    }
    @Test fun trimmedExpenseEventsKeepScheduleAndFullGetOwnsRemoval() {
        val base = MobileSnapshot(true, 1, start.toString(), "MNT", SpendSnapshot(), heater = schedule)
        val event = base.copy(heater = null)
        assertEquals(schedule, SnapshotMerge.mergeRealtime(base, event).heater)
        assertNull(SnapshotMerge.mergeFullGet(base, event).heater)
    }
}
