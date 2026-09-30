package life.android

import life.android.data.QuarterHour
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class QuarterHourTest {
    private fun time(value: String) = Instant.parse(value).toEpochMilli()
    @Test fun alignsToWallClockRatherThanLaunchTime() {
        assertEquals(time("2026-09-30T00:15:00Z"), QuarterHour.next(time("2026-09-30T00:09:00Z")))
        assertEquals(time("2026-09-30T00:30:00Z"), QuarterHour.next(time("2026-09-30T00:15:00Z")))
        assertEquals(time("2026-10-01T00:00:00Z"), QuarterHour.next(time("2026-09-30T23:59:59Z")))
    }
    @Test fun skipsLateWorkAndSharesSlotsAcrossSchedulers() {
        assertFalse(QuarterHour.inWindow(time("2026-09-30T00:24:00Z")))
        assertTrue(QuarterHour.inWindow(time("2026-09-30T00:15:20Z")))
        assertEquals(QuarterHour.slot(time("2026-09-30T00:15:00Z")), QuarterHour.slot(time("2026-09-30T00:15:20Z")))
    }
}
