package life.android

import kotlinx.serialization.decodeFromString
import life.android.data.LifeJson
import life.android.data.MobileSnapshot
import life.android.data.SnapshotMerge
import life.android.data.SpendSnapshot
import life.android.ui.activity.activityTransactions
import life.android.ui.activity.refundDescription
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ActivityTransactionsTest {
    private val linked = LifeJson.decodeFromString<SpendSnapshot>(
        """{"transactions":[
          {"id":"sms:credit","amount":41.25,"category":"other","date":"2026-11-07","createdAt":"2026-11-07T02:00:00Z",
           "bankOnly":true,"refundPartnerId":"sms:debit",
           "bank":{"id":"sms:credit","direction":"income","amount":41.25,"balance":100,"date":"2026-11-07",
                   "occurredAt":"2026-11-07T02:00:00Z","recordedAt":"2026-11-07T02:00:01Z","note":"Reversal"}},
          {"id":"sms:debit","amount":41.25,"category":"other","date":"2026-11-06","createdAt":"2026-11-06T07:00:00Z",
           "bankOnly":true,"refundPartnerId":"sms:credit",
           "bank":{"id":"sms:debit","direction":"expense","amount":41.25,"balance":58.75,"date":"2026-11-06",
                   "occurredAt":"2026-11-06T07:00:00Z","recordedAt":"2026-11-07T02:00:02Z","note":"Shop"}}
        ]}""",
    )

    @Test
    fun delayedBankOnlyDebitsStayVisibleAndLinksUseBankIdsEvenForTrackedPurchases() {
        val (credit, debit) = linked.transactions
        for (purchase in listOf(debit, debit.copy(id = "expense", bankOnly = false))) {
            val snapshot = linked.copy(transactions = listOf(credit, purchase))
            for (receiptsOnly in listOf(false, true)) {
                val rows = snapshot.activityTransactions(receiptsOnly)
                assertEquals(listOf(credit, purchase), rows)
                val receipts = rows.mapNotNull { it.bank }.associateBy { it.id }
                assertEquals("Анхны төлбөр · 2026.11.06 · Shop", credit.refundDescription(receipts))
                assertEquals("Буцаалт · 2026.11.07 · Reversal", purchase.refundDescription(receipts))
                assertNull(credit.refundDescription(emptyMap()))
            }
        }
    }

    @Test
    fun olderSnapshotsAndUnlinkKeepReceiptsWithoutInferringAMatch() {
        val old = LifeJson.decodeFromString<SpendSnapshot>(
            """{"expenses":[{"id":"manual","amount":50,"category":"other","date":"2026-11-07","createdAt":"2026-11-07T01:00:00Z"}]}""",
        )
        assertNull(old.activityTransactions(false).single().refundPartnerId)
        assertTrue(old.activityTransactions(true).isEmpty())
        val previous = MobileSnapshot(true, 1, "2026-11-07T03:00:00Z", "MNT", linked)
        val compact = previous.copy(generatedAt = "2026-11-07T03:01:00Z", spend = SpendSnapshot())
        val merged = SnapshotMerge.mergeRealtime(previous, compact)
        assertEquals(linked.transactions, merged.spend.transactions)
        val cleared = linked.copy(transactions = linked.transactions.map { it.copy(refundPartnerId = null) })
        val refreshed = SnapshotMerge.mergeFullGet(merged, previous.copy(generatedAt = "2026-11-07T03:02:00Z", spend = cleared))
        val rows = refreshed.spend.activityTransactions(false)
        assertEquals(linked.transactions.map { it.bank }, rows.map { it.bank })
        assertTrue(rows.all { it.refundPartnerId == null })
    }
}
