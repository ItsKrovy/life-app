package life.android

import life.android.realtime.LifePusher
import org.junit.Assert.assertEquals
import org.junit.Test

class LifePusherTokenTest {
    @Test
    fun stripsWrappedQuotesFromServerEnv() {
        assertEquals("e94453c748f2f1ad11df", LifePusher.cleanToken("\"e94453c748f2f1ad11df\""))
        assertEquals("ap4", LifePusher.cleanToken("\"ap4\""))
        assertEquals("ap4", LifePusher.cleanToken("'ap4'"))
        assertEquals("ap4", LifePusher.cleanToken("  \"ap4\"  "))
        assertEquals("ap4", LifePusher.cleanToken("ap4"))
        assertEquals("", LifePusher.cleanToken(null))
    }
}
