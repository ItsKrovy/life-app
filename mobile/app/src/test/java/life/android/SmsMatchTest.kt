package life.android

import life.android.sms.InboxSms
import life.android.sms.SmsMatch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SmsMatchTest {
    private val allowedSenders = "GOLOMT, 4336"
    private val debit = InboxSms(
        address = "GOLOMT",
        body = "110*****02 has been debited with 10,000.00. Date: 2026-08-23. Remarks: POS UB PAY Balance: 351,878.57,",
        dateMillis = 3,
    )
    private val credit = InboxSms(
        address = "4336",
        body = "110*****02 has been credited with 50,000.00. Date: 2026-08-23. Remarks: CASH BACK Balance: 401,878.57,",
        dateMillis = 2,
    )
    private val other = InboxSms(
        address = "GOLOMT",
        body = "Your OTP is 123456",
        dateMillis = 1,
    )

    @Test
    fun detectsBankBodies() {
        assertTrue(SmsMatch.looksLikeBank(debit.body))
        assertTrue(SmsMatch.looksLikeBank(credit.body))
        assertFalse(SmsMatch.looksLikeBank(other.body))
        assertFalse(SmsMatch.looksLikeBank("  "))
    }

    private val tdbCredit = InboxSms("TDB",
        "TDB: Tanii 4000000000 dansand 56,000.00 MNT orlogo hiigdej bolomjit uldegdel 56,000.00 bolloo. 11.15.26", 5)
    private val tdbDebit = InboxSms("TDB",
        "TDB: Tanii 4000000000 dansnaas -5,000.00 MNT zarlaga hiigdej bolomjit uldegdel 50,950.00 bolloo. 11.15.26", 6)

    @Test
    fun detectsTdbReceiptsAndSelectsThemForBalanceRefresh() {
        assertTrue(SmsMatch.looksLikeBank(tdbCredit.body))
        assertTrue(SmsMatch.looksLikeBank(tdbDebit.body))
        assertTrue(SmsMatch.looksLikeBank(tdbDebit.body.replace(" MNT ", "\nMNT ")))
        assertFalse(SmsMatch.looksLikeBank("TDB: Your OTP is 123456"))
        val rows = listOf(tdbDebit.copy(body = "TDB: Your OTP is 123456", dateMillis = 7), tdbDebit, tdbCredit, debit)
        assertEquals(tdbDebit, SmsMatch.pickLatest(rows, "TDB", "TDB"))
        assertEquals(tdbDebit, SmsMatch.pickLatest(rows, "", "TDB"))
        assertEquals(debit, SmsMatch.pickLatest(rows, "TDB", "GOLOMT"))
        assertNull(SmsMatch.pickLatest(listOf(tdbDebit), "TDB", "GOLOMT"))
    }

    @Test
    fun excludesAuthenticationCodesAndUnrelatedMessagesFromRelayAndRefresh() {
        assertTrue(SmsMatch.isRelayMessage(tdbDebit.body))
        assertTrue(SmsMatch.isRelayMessage("KOD: 21817, uldegdel: 1,000 MNT baina."))
        assertTrue(SmsMatch.isRelayMessage("KOD: 21817, tulburiin uldegdelgui baina."))
        assertFalse(SmsMatch.isRelayMessage(other.body))
        assertFalse(SmsMatch.isRelayMessage("Your monthly bank newsletter"))
        assertNull(SmsMatch.pickLatest(listOf(other), "GOLOMT", allowedSenders))
    }

    @Test
    fun senderMatchIsLoose() {
        assertTrue(SmsMatch.senderMatches("GOLOMT", "golomt"))
        assertTrue(SmsMatch.senderMatches("GOLOMT BANK", "GOLOMT"))
        assertTrue(SmsMatch.senderMatches("+976-4336", "4336"))
        assertFalse(SmsMatch.senderMatches("KHAN", "GOLOMT"))
        assertTrue(SmsMatch.senderMatches("GOLOMT", "  "))
    }

    @Test
    fun pickPrefersConfiguredSenderBankSms() {
        val rows = listOf(debit, credit, other)
        assertEquals(debit, SmsMatch.pickLatest(rows, "GOLOMT", allowedSenders))
        assertEquals(credit, SmsMatch.pickLatest(rows, "4336", allowedSenders))
        assertEquals(debit, SmsMatch.pickLatest(rows, "", allowedSenders))
        assertNull(SmsMatch.pickLatest(emptyList(), "GOLOMT", allowedSenders))
    }

    @Test
    fun pickFallsBackToAnyBankSms() {
        val rows = listOf(credit, other)
        assertEquals(credit, SmsMatch.pickLatest(rows, "GOLOMT", allowedSenders))
    }

    @Test
    fun refreshOnlyConsidersAllowedSendersIncludingFallbacks() {
        val rows = listOf(debit, credit, other)
        assertEquals(credit, SmsMatch.pickLatest(rows, "GOLOMT", "4336"))
        assertEquals(credit, SmsMatch.pickLatest(rows, "", "4336"))
        assertNull(SmsMatch.pickLatest(rows, "GOLOMT", "132525"))
        assertNull(SmsMatch.pickLatest(rows, "", ""))
        assertNull(SmsMatch.pickLatest(listOf(other), "GOLOMT", "4336"))
    }

    @Test
    fun looseWebPreferenceCannotExpandTheLocalAllowlist() {
        val promo = debit.copy(address = "GOLOMTPROMO", dateMillis = 4)
        val rows = listOf(promo, debit, credit)
        assertEquals(debit, SmsMatch.pickLatest(rows, "GOLOMT", "GOLOMT"))
        assertNull(SmsMatch.pickLatest(listOf(promo), "GOLOMT", "GOLOMT"))
    }
}
