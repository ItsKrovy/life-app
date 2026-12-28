package life.android

import life.android.sms.SmsSenderFilter
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SmsSenderFilterTest {
    @Test
    fun defaultsAllowOnlyTheRequestedSenders() {
        val allowed = SmsSenderFilter.DEFAULT_SENDERS
        assertFalse(SmsSenderFilter.isAllowed("TDB", allowed))
        assertTrue(SmsSenderFilter.isAllowed("tdb", SmsSenderFilter.initialSenders(true)))
        assertFalse(SmsSenderFilter.isAllowed("132525", SmsSenderFilter.initialSenders(true)))
        assertTrue(SmsSenderFilter.isAllowed("132525", allowed))
        assertTrue(SmsSenderFilter.isAllowed("GolomtBank", allowed))
        assertFalse(SmsSenderFilter.isAllowed("TDBPromo", allowed))
        assertFalse(SmsSenderFilter.isAllowed("137004", allowed))
        assertFalse(SmsSenderFilter.isAllowed("Friend", allowed))
    }

    @Test
    fun acceptsSenderNamesAndFormattedNumbers() {
        val allowed = "132525, GolomtBank\r\n+976 9911 2233; 137004"
        assertTrue(SmsSenderFilter.isAllowed(" 132-525 ", allowed))
        assertTrue(SmsSenderFilter.isAllowed("GOLOMT BANK", allowed))
        assertTrue(SmsSenderFilter.isAllowed("+976-9911-2233", allowed))
        assertTrue(SmsSenderFilter.isAllowed("137004", allowed))
    }

    @Test
    fun neverMatchesPartOfASender() {
        val allowed = "132525, GolomtBank"
        assertFalse(SmsSenderFilter.isAllowed("99132525", allowed))
        assertFalse(SmsSenderFilter.isAllowed("+976132525", allowed))
        assertFalse(SmsSenderFilter.isAllowed("1325259", allowed))
        assertFalse(SmsSenderFilter.isAllowed("GolomtBankPromo", allowed))
        assertFalse(SmsSenderFilter.isAllowed("Golomt", allowed))
    }

    @Test
    fun emptyOrInvalidListAndMissingSenderBlockUploads() {
        for (allowed in listOf("", "  ", ",;\n", "---, + ()")) {
            assertFalse(SmsSenderFilter.isAllowed("132525", allowed))
            assertFalse(SmsSenderFilter.isAllowed("GolomtBank", allowed))
        }
        for (sender in listOf(null, "", " ", "+-()")) {
            assertFalse(SmsSenderFilter.isAllowed(sender, SmsSenderFilter.DEFAULT_SENDERS))
        }
    }
}
