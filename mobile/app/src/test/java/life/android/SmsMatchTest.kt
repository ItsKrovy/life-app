package life.android

import kotlinx.coroutines.runBlocking
import life.android.data.BankSwitchStatus
import life.android.data.SmsSubmitter
import life.android.data.recoverReceipts
import life.android.data.SwitchReceipt
import life.android.data.SwitchCorrection
import life.android.sms.InboxSms
import life.android.sms.SmsMatch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SmsMatchTest {
    private fun matches(rows: List<InboxSms>, state: BankSwitchStatus, senders: String) =
        SmsMatch.scanReceipts(rows, state, senders).mapNotNull { it.row }.toSet()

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
        assertNull(SmsMatch.pickLatest(rows, "TDB", "GOLOMT"))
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
    fun pendingRefreshFindsOnlyMissingReceiptsWithOriginalTimeAndDeviceConsent() {
        val state = BankSwitchStatus("pending", "132525", id = "fixture", transfer = 5000.0, tdb = 5100.0,
            startedAt = "1970-01-01T00:00:00.005Z", expiresAt = "1970-01-01T00:00:00.010Z")
        val sent = tdbDebit.copy(body = tdbDebit.body.replace("50,950.00", "100.00"))
        val arrival = credit.copy(address = "132525", dateMillis = 7, body = credit.body.replace("50,000.00", "5,000.00"))
        val rows = listOf(arrival.copy(address = "99132525"), arrival.copy(sentMillis = 4),
            sent.copy(body = sent.body.replace("5,000.00", "100.00")), arrival, sent)
        val allowed = "132525, TDB, 137004"
        assertEquals(setOf(arrival, sent), matches(rows, state, allowed))
        val partial = state.copy(incoming = SwitchReceipt(5000.0))
        assertEquals(setOf(sent), matches(rows, partial, allowed))
        assertEquals(emptySet<InboxSms>(), matches(rows, partial, "132525, 137004"))
        assertEquals(emptySet<InboxSms>(), matches(rows, state.copy(status = "completed"), allowed))
        assertEquals(emptySet<InboxSms>(), matches(rows, partial.copy(outgoing = SwitchReceipt(5000.0)), allowed))
    }

    @Test
    fun correctionRecoversOnlyTheActualPairWithAnExactTdbResidual() {
        val planned = BankSwitchStatus("pending", "GolomtBank", id = "fixture", transfer = 5100.0, tdb = 5200.0,
            startedAt = "1970-01-01T00:00:00.005Z", expiresAt = "1970-01-02T00:00:00.005Z")
        val approved = "GolomtBank, TDB, 137004"
        val golomt = credit.copy(address = "GolomtBank", dateMillis = 7, body = credit.body.replace("50,000.00", "5,000.00"))
        val rows = listOf(tdbDebit.copy(sentMillis = 4), tdbDebit.copy(body = tdbDebit.body.replace("50,950.00", "0.00")),
            golomt.copy(address = "132525"), tdbDebit, golomt)
        assertEquals(emptySet<InboxSms>(), matches(rows, planned, approved))
        val reviewed = planned.copy(correction = SwitchCorrection(5000.0, 50950.0))
        assertEquals(setOf(tdbDebit, golomt), matches(rows, reviewed, approved))
        assertEquals(setOf(golomt), matches(rows, reviewed.copy(outgoing = SwitchReceipt(5000.0)), approved))
        assertEquals(emptySet<InboxSms>(), matches(rows, reviewed.copy(incoming = SwitchReceipt(5000.0)), "GolomtBank"))
        assertNull(SmsMatch.receiptWindow(reviewed.copy(expiresAt = "1970-01-03T00:00:00Z")))
    }

    @Test
    fun oneScanSubmitsBothBanksAndReportsOnlyUnconfirmedReceipts() = runBlocking {
        val state = BankSwitchStatus("pending", "GolomtBank", id = "fixture", transfer = 5000.0,
            startedAt = "2026-11-15T04:00:00Z", expiresAt = "2026-11-15T04:09:59.999Z",
            correction = SwitchCorrection(5000.0, 50950.0, "review", "2026-11-15T12:00"))
        val time = java.time.Instant.parse(state.startedAt).toEpochMilli()
        val out = tdbDebit.copy(dateMillis = time + 7_000, sentMillis = time / 1000)
        val incoming = credit.copy(address = "Golomt Bank", dateMillis = time + 60_000,
            body = credit.body.replace("50,000.00", "5,000.00").replace("2026-08-23", "2026-11-15"))
        val allowed = "TDB, GolomtBank, 137004"
        for (rows in listOf(listOf(out, incoming), listOf(incoming, out))) {
            val checks = SmsMatch.scanReceipts(rows + rows, state, allowed)
            val sent = mutableListOf<String>()
            val message = recoverReceipts(state, checks, { payload ->
                assertEquals("fixture", payload.bankSwitchId)
                assertEquals("review", payload.bankSwitchCorrectionId)
                sent.add(payload.sender)
                if (payload.sender == "TDB") {
                    assertEquals(state.startedAt, payload.timestamp)
                    SmsSubmitter.Result.Accepted(false, "inactive_bank")
                } else SmsSubmitter.Result.Accepted(false, "bank_switch")
            }) { state.copy(incoming = SwitchReceipt(5000.0)) }
            assertEquals(listOf("TDB", "Golomt Bank"), sent)
            assertTrue(message!!.contains("TDB") && !message.contains("Golomt"))
            val partial = state.copy(incoming = SwitchReceipt(5000.0))
            assertNull(recoverReceipts(partial, SmsMatch.scanReceipts(rows, partial, allowed), {
                assertEquals("TDB", it.sender)
                SmsSubmitter.Result.Accepted(true, "bank_switch")
            }) { partial.copy(outgoing = SwitchReceipt(5000.0)) })
        }
        val checks = SmsMatch.scanReceipts(listOf(out.copy(sentMillis = time - 1), incoming), state, "TDB")
        assertTrue(checks.all { it.row == null })
        assertTrue(checks.first().reason.contains("цаг"))
        assertTrue(checks.last().reason.contains("зөвшөөрөөгүй"))
        assertTrue(matches(listOf(out, incoming), state.copy(startedAt = "2026-11-15T04:04:00Z"), allowed).isEmpty())
    }

    @Test
    fun golomtRefreshDoesNotSubmitOldBankOrUnapprovedAddresses() {
        val golomt = credit.copy(address = "Golomt Bank")
        val numeric = debit.copy(address = "132525")
        val allowed = "TDB, 137004, GolomtBank, 132525"
        val rows = listOf(tdbDebit, numeric, golomt)
        assertEquals(numeric, SmsMatch.pickLatest(rows, "", allowed))
        assertEquals(golomt, SmsMatch.pickLatest(rows, "GolomtBank", allowed))
        assertEquals(numeric, SmsMatch.pickLatest(rows, "132525", allowed))
        assertNull(SmsMatch.pickLatest(rows, "132525", "TDB, 137004"))
        assertNull(SmsMatch.pickLatest(listOf(tdbDebit), "GolomtBank", allowed))
        assertNull(SmsMatch.pickLatest(listOf(golomt.copy(address = "GolomtBankPromo")), "GolomtBank", "GolomtBankPromo"))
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
