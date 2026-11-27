package life.android

import life.android.data.Money
import life.android.data.pluralDays
import org.junit.Assert.assertEquals
import org.junit.Test

class MoneyTest {
    @Test
    fun mntHasTugrikSignAndThousands() {
        assertEquals("₮1,660,000", Money.format(1_660_000.0, "MNT"))
        assertEquals("₮586,000", Money.format(586_000.0))
        assertEquals("₮0", Money.format(0.0))
    }

    @Test
    fun roundsFractionalMntWithNumberFormat() {
        assertEquals("₮38", Money.format(37.6, "MNT"))
    }

    @Test
    fun compactUsesKAndM() {
        assertEquals("7.5k", Money.compact(7_500.0))
        assertEquals("50k", Money.compact(50_000.0))
        assertEquals("1.2m", Money.compact(1_200_000.0))
    }

    @Test
    fun percentAndDays() {
        assertEquals("+12%", Money.percent(12.0))
        assertEquals("1 хоног", pluralDays(1))
        assertEquals("3 хоног", pluralDays(3))
    }
}
