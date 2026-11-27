package life.android

import life.android.data.MobileSnapshot
import life.android.data.SnapshotMerge
import life.android.data.SpendSnapshot
import life.android.data.SteamReminderPlan
import life.android.data.SteamSale
import life.android.data.SteamWish
import life.android.data.SteamWishlist
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class SteamReminderTest {
    private val deal = SteamSale(75, 1499, "2026-11-30T16:00:00Z")
    private val item = SteamWish("rdr", "Red Dead Redemption", steamSale = deal)
    private val wishlist = SteamWishlist(listOf(item), "3600")

    @Test fun remindersStartAtSevenDaysAndStopAtTheExactDeadline() {
        fun due(at: String) = SteamReminderPlan.due(wishlist, Instant.parse(at))
        assertTrue(due("2026-11-22T01:00:00Z").isEmpty())
        assertEquals(listOf(item to deal), due("2026-11-23T01:00:00Z"))
        assertEquals("6 хоног үлдлээ", deal.countdown(Instant.parse("2026-11-24T01:00:00Z")))
        assertEquals("Өнөөдөр дуусах болно", deal.countdown(Instant.parse("2026-11-30T01:00:00Z")))
        assertTrue(due("2026-11-30T16:00:00Z").isEmpty())
        assertEquals("2026-11-24T01:00:00Z", SteamReminderPlan.nextAlarm(Instant.parse("2026-11-24T00:59:00Z")).toInstant().toString())
        assertEquals("$14.99 USD", deal.usdPrice())
        assertEquals("53,964₮", deal.mntPrice(wishlist.usdToMntRate))
    }

    @Test fun undatedSalesDoNotRemindAndExpiredOverridesYieldToSteam() {
        val now = Instant.parse("2026-11-24T01:00:00Z")
        val expired = deal.copy(endsAt = now.toString())
        assertEquals(deal, item.copy(manualSale = expired).activeSale(now))
        val undated = item.copy(steamSale = deal.copy(endsAt = null))
        assertTrue(SteamReminderPlan.due(SteamWishlist(listOf(undated)), now).isEmpty())
    }

    @Test fun compactExpenseUpdatesPreserveWishlistAndFullSnapshotsCanClearIt() {
        val before = MobileSnapshot(true, 1, "2026-11-24T01:00:00Z", "MNT", SpendSnapshot(), steamWishlist = wishlist)
        val event = before.copy(generatedAt = "2026-11-24T01:00:01Z", steamWishlist = null)
        assertEquals(wishlist, SnapshotMerge.mergeRealtime(before, event).steamWishlist)
        val empty = SteamWishlist()
        val full = before.copy(steamWishlist = empty)
        assertEquals(empty, SnapshotMerge.mergeFullGet(event.copy(steamWishlist = wishlist), full).steamWishlist)
    }
}
