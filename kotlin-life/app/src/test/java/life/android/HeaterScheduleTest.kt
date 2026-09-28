package life.android

import life.android.data.*
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class HeaterScheduleTest {
    private val start = Instant.parse("2026-09-28T15:45:00Z")
    private val schedule = HeaterSchedule(mode = "repeat", startsAt = start.toString())
    @Test fun boundariesAndCountdown() {
        assertEquals("Heater is on", schedule.status(start))
        assertEquals("Heater is on", schedule.status(start.plusSeconds(1799)))
        assertEquals("Heater will be on in 150min", schedule.status(start.plusSeconds(1800)))
        assertEquals("Heater will be on in 20min", schedule.status(start.plusSeconds(160 * 60)))
        assertEquals("Heater is on", schedule.status(start.plusSeconds(180 * 60)))
        assertEquals("Heater will be on in 1min", schedule.status(start.minusSeconds(1)))
    }
    @Test fun irregularDailyToggleRanges() {
        val daily = HeaterSchedule(periods = listOf(HeaterPeriod("23:45", "00:15"), HeaterPeriod("00:00", "00:30"), HeaterPeriod("07:10", "08:05")))
        assertEquals("Heater is on", daily.status(Instant.parse("2026-09-28T16:15:00Z")))
        assertEquals("Heater will be on in 20min", daily.status(Instant.parse("2026-09-28T22:50:00Z")))
        assertEquals("Heater is on", daily.status(Instant.parse("2026-09-28T23:10:00Z")))
    }
    @Test fun pausedAndUnconfigured() {
        assertEquals("Heater schedule paused", schedule.copy(enabled = false).status(start))
        assertEquals("Set heater start time", HeaterSchedule(mode = "repeat").status(start))
    }
    @Test fun trimmedExpenseEventsKeepScheduleAndFullGetOwnsRemoval() {
        val base = MobileSnapshot(true, 1, start.toString(), "MNT", SpendSnapshot(), heater = schedule)
        val event = base.copy(heater = null)
        assertEquals(schedule, SnapshotMerge.mergeRealtime(base, event).heater)
        assertNull(SnapshotMerge.mergeFullGet(base, event).heater)
    }
}
