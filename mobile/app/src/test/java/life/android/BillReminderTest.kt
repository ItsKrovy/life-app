package life.android

import life.android.data.*
import org.junit.Assert.*
import org.junit.Test
import java.time.ZonedDateTime

class BillReminderTest {
    @Test fun cachedRemindersApplySaleToTheDueDateAndRestoreTheBasePriceAfterExpiry() {
        val bill = ScheduledBill("sale", "Internet", 35000.0, "2026-11-09", baseAmount = 50000.0,
            discountedAmount = 35000.0, discount = BillDiscount(30.0, "2026-11-09", "2026-12-09"))
        assertEquals(50000.0, BillReminderPlan.amountDue(bill, java.time.LocalDate.parse("2026-11-08")), 0.0)
        assertEquals(35000.0, BillReminderPlan.amountDue(bill, java.time.LocalDate.parse("2026-11-09")), 0.0)
        assertEquals(50000.0, BillReminderPlan.amountDue(bill, java.time.LocalDate.parse("2026-12-09")), 0.0)
        val foreign = bill.copy(amount = 20107.23, baseAmount = 28740.03, discountedAmount = 20107.23)
        assertEquals(20107.23, BillReminderPlan.amountDue(foreign, java.time.LocalDate.parse("2026-11-09")), 0.0)
        assertEquals(35000.0, BillReminderPlan.amountDue(bill.copy(baseAmount = null), java.time.LocalDate.parse("2026-12-09")), 0.0)
    }

    private val electricity = ScheduledBill("power", "Electricity", 150000.0, "2026-09-20", "monthly", 20)
    private val advice = BillAdvice("2026-09-19", "2026-09-26", BillSummary("power", "Electricity", 150000.0, "2026-09-20"), 150000.0, 1, 0, 50000.0, 100000.0, 0.0,
        marked = listOf(MarkedBillAdvice("power", "Electricity", 150000.0, "2026-09-20", 1, 50000.0, 100000.0, 2, false, "partial")),
        markedCount = 1, markedTotal = 150000.0, rawLeftover = 50000.0, spendableAfterBills = 0.0, zeroSpendDays = 2, dailyPlan = 50000.0)
    private fun snap(advice: BillAdvice? = this.advice, bills: BillsSnapshot? = BillsSnapshot(items = listOf(electricity))) = MobileSnapshot(
        ok = true, version = 1, generatedAt = "2026-09-19T00:00:00Z", currency = "MNT",
        spend = SpendSnapshot(canSpend = 50000.0, leftover = Leftover(50000.0, 100000.0, 50000.0, 2, 50000.0), billAdvice = advice), bills = bills,
    )

    @Test fun reminderIsAtEightOnDayBeforeInLocalZone() {
        val before = ZonedDateTime.parse("2026-09-19T07:59:00+08:00[Asia/Ulaanbaatar]")
        val atEight = before.withHour(8).withMinute(0)
        assertEquals(atEight, BillReminderPlan.nextAlarm(before))
        assertTrue(BillReminderPlan.dueTomorrow(listOf(electricity), before).isEmpty())
        assertEquals(listOf(electricity), BillReminderPlan.dueTomorrow(listOf(electricity), atEight))
        assertEquals(atEight.plusDays(1), BillReminderPlan.nextAlarm(atEight))
        assertTrue(BillReminderPlan.dueTomorrow(listOf(electricity), atEight.plusDays(1)).isEmpty())
    }

    @Test fun schedulesCalendarEightAcrossDaylightSavingAndYearBoundary() {
        val beforeDst = ZonedDateTime.parse("2026-03-07T09:00:00-05:00[America/New_York]")
        assertEquals("2026-03-08T08:00-04:00[America/New_York]", BillReminderPlan.nextAlarm(beforeDst).toString())
        val december = ZonedDateTime.parse("2026-12-31T09:00:00+08:00[Asia/Ulaanbaatar]")
        assertEquals(2027, BillReminderPlan.nextAlarm(december).year)
        assertEquals(8, BillReminderPlan.nextAlarm(december).hour)
    }

    @Test fun recurrenceHandlesMonthEndsLeapYearsAndMultipleBills() {
        val monthEnd = electricity.copy(nextDue = "2024-01-31", anchorDay = 31)
        val now = ZonedDateTime.parse("2024-02-28T08:00:00+08:00[Asia/Ulaanbaatar]")
        assertEquals(2, BillReminderPlan.dueTomorrow(listOf(monthEnd, monthEnd.copy(id = "internet")), now).size)
        val annual = electricity.copy(nextDue = "2024-02-29", anchorDay = 29, frequency = "yearly")
        assertEquals(listOf(annual), BillReminderPlan.dueTomorrow(listOf(annual), ZonedDateTime.parse("2025-02-27T08:00:00+08:00[Asia/Ulaanbaatar]")))
        assertTrue(BillReminderPlan.dueTomorrow(listOf(annual), ZonedDateTime.parse("2025-03-28T08:00:00+08:00[Asia/Ulaanbaatar]")).isEmpty())
    }

    @Test fun hourlyForecastRemindsOnceUsingTheDevicesCalendar() {
        val forecast = ScheduledBill("hourly", "Streaming", 19.95, "2026-09-20",
            estimatedAt = "2026-09-19T17:30:00Z", currency = "USD")
        val mongolia = ZonedDateTime.parse("2026-09-19T08:00:00+08:00[Asia/Ulaanbaatar]")
        assertEquals(listOf(forecast), BillReminderPlan.dueTomorrow(listOf(forecast), mongolia))
        assertTrue(BillReminderPlan.dueTomorrow(listOf(forecast), mongolia.plusMonths(1)).isEmpty())
        assertTrue(BillReminderPlan.dueTomorrow(listOf(forecast), mongolia.withZoneSameInstant(java.time.ZoneOffset.UTC)).isEmpty())
        val toronto = ZonedDateTime.parse("2026-09-18T08:00:00-04:00[America/Toronto]")
        assertEquals(listOf(forecast), BillReminderPlan.dueTomorrow(listOf(forecast), toronto))
        val next = BillSummary("hourly", "Streaming", 71000.0, forecast.nextDue, estimatedAt = forecast.estimatedAt)
        assertTrue(BillCopy.nextLine(advice.copy(next = next))!!.contains("9-р сарын 20 01:30"))
    }

    @Test fun paidOrRemovedBillsNoLongerRemindAndKeysIdentifyCycles() {
        val now = ZonedDateTime.parse("2026-09-19T08:00:00+08:00[Asia/Ulaanbaatar]")
        assertTrue(BillReminderPlan.dueTomorrow(listOf(electricity.copy(nextDue = "2026-10-20")), now).isEmpty())
        assertTrue(BillReminderPlan.dueTomorrow(emptyList(), now).isEmpty())
        assertNotEquals(BillReminderPlan.deliveryKey(electricity, now.toLocalDate()), BillReminderPlan.deliveryKey(electricity, now.toLocalDate().plusMonths(1)))
        assertTrue(BillReminderPlan.dueTomorrow(listOf(electricity.copy(nextDue = "broken")), now).isEmpty())
    }

    @Test fun notificationIncludesNextBillAndShortfallInsteadOfSpendableSurplus() {
        val board = NotifyCopy.dashboard(snap())
        assertEquals("Дараагийн төлбөр: Electricity · 9-р сарын 20 · ₮150,000", board.nextBill)
        assertTrue(board.billWarning!!.contains("дутуу"))
        assertTrue(board.billWarning!!.contains("₮100,000"))
        assertEquals("₮0", board.canSpend)
        assertTrue(board.billsReserved)
        assertTrue(BillCopy.warning(advice.copy(shortfall = null))!!.contains("шинэчилнэ үү"))
        assertFalse(BillCopy.warning(advice.copy(shortfall = 0.0, safeToSpend = 50000.0, spendableAfterBills = 50000.0))!!.contains("дутуу"))
    }

    @Test fun partialRealtimeRetainsScheduleButInvalidatesMissingCoverageAndFullGetClearsBills() {
        val old = snap()
        val partial = snap(advice = null, bills = null).copy(generatedAt = "2026-09-19T00:01:00Z")
        val merged = SnapshotMerge.mergeRealtime(old, partial)
        assertEquals(old.bills, merged.bills)
        assertNull(merged.spend.billAdvice?.safeToSpend)
        val full = snap(advice = advice.copy(next = null, dueSoonCount = 0), bills = BillsSnapshot()).copy(generatedAt = "2026-09-19T00:02:00Z")
        assertTrue(SnapshotMerge.mergeFullGet(merged, full).bills!!.items.isEmpty())
    }

    @Test fun fullGetDoesNotResurrectPaidBillsWhenAnExpenseEventIsNewer() {
        val realtime = snap().copy(generatedAt = "2026-09-19T00:02:00Z")
        val full = snap(advice = advice.copy(next = null, dueSoonCount = 0), bills = BillsSnapshot())
        val merged = SnapshotMerge.mergeFullGet(realtime, full)
        assertNull(merged.spend.billAdvice?.next)
        assertNull(merged.spend.billAdvice?.safeToSpend)
        assertTrue(merged.bills!!.items.isEmpty())
    }

    @Test fun periodLineShowsTheServiceThePaymentBuys() {
        assertEquals("Хамрах хугацаа: 2026 оны 9-р сарын 1 – 9-р сарын 30", BillCopy.periodLine("2026-09-01", "2026-09-30"))
        assertEquals("Хамрах хугацаа: 2025 оны 12-р сарын 15 – 2026 оны 1-р сарын 14", BillCopy.periodLine("2025-12-15", "2026-01-14"))
        assertNull(BillCopy.periodLine(null, "2026-09-30"))
        assertNull(BillCopy.periodLine("broken", "2026-09-30"))
    }

    @Test fun fxWarningUsesServerSuccessfulRefreshAndClearsAfterRecovery() {
        val stale = FxStatus("2026-09-19T00:00:00Z", true, 2)
        assertEquals("Валютын ханш · Хамгийн сүүлд шинэчилсэн: 2 хоногийн өмнө", BillCopy.fxWarning(stale))
        assertEquals("Валютын ханш · Хамгийн сүүлд шинэчилсэн: 1 хоногийн өмнө", BillCopy.fxWarning(stale.copy(staleDays = 1)))
        assertNull(BillCopy.fxWarning(stale.copy(isStale = false, staleDays = 0)))
        assertNull(BillCopy.fxWarning(null))
        assertTrue(BillCopy.fxWarning(FxStatus(isStale = true))!!.contains("алга"))
    }

    @Test fun laterUnfundableBillCannotHideBehindCoveredFirstBill() {
        val first = advice.marked.first().copy(shortfall = 0.0, coverage = "covered", achievableByDue = true)
        val later = first.copy(id = "rent", name = "Rent", shortfall = 100000.0, coverage = "shortfall", achievableByDue = false)
        val warning = BillCopy.warning(advice.copy(marked = listOf(first, later), markedCount = 2))!!
        assertTrue(warning.contains("Rent"))
        assertTrue(warning.contains("хугацаанд нь төлөхөд"))
        assertFalse(warning.contains("хугацаанд нь төлөх боломжтой"))
    }

    @Test fun allDeadlinesMustBeAchievableAndRecoveryStatesStayDistinct() {
        val recoverable = advice.copy(marked = advice.marked.map { it.copy(achievableByDue = true) }, fundingEnd = "2026-09-30")
        assertTrue(BillCopy.warning(recoverable)!!.contains("тэмдэглэсэн төлбөрүүд"))
        assertTrue(BillCopy.warning(recoverable)!!.contains("Өдрийн төсөв хэвээр"))
        val noPlan = recoverable.copy(dailyPlan = null, zeroSpendDays = null,
            marked = recoverable.marked.map { it.copy(achievableByDue = null, zeroSpendDays = null) })
        assertTrue(BillCopy.warning(noPlan)!!.contains("өдрийн төсөв тогтооно уу"))
        assertFalse(BillCopy.warning(noPlan)!!.contains("хугацаанд нь төлөхөд"))
        assertTrue(BillCopy.warning(noPlan.copy(dailyPlan = 50000.0, fundingEnd = null))!!.contains("мөчлөгийн үлдэгдэл, дуусах огноо"))
        assertTrue(BillCopy.warning(recoverable.copy(marked = listOf(recoverable.marked.first().copy(coverage = "unknown"))))!!.contains("валютын ханш"))
    }

    @Test fun missingFxAmountsDecodeAndDisplayAsUnavailable() {
        val json = """{"asOf":"2026-09-19","through":"2026-09-29","dueSoonTotal":null,"next":{"id":"usd","name":"Foreign","amount":null,"nextDue":"2026-09-20"},"marked":[{"id":"usd","name":"Foreign","amount":null,"nextDue":"2026-09-20","occurrenceId":"usd-date"}],"markedCount":1}"""
        val decoded = LifeJson.decodeFromString(BillAdvice.serializer(), json)
        assertTrue(BillCopy.nextLine(decoded)!!.contains("Дүнг тооцоолоогүй"))
        assertTrue(BillCopy.warning(decoded)!!.contains("валютын ханш"))
        assertEquals("usd-date", decoded.marked.first().occurrenceId)
    }

    @Test fun oldSnapshotsDecodeWithoutBillFields() {
        val old = """{"ok":true,"version":1,"generatedAt":"t","currency":"MNT","spend":{}}"""
        val decoded = LifeJson.decodeFromString(MobileSnapshot.serializer(), old)
        assertNull(decoded.bills)
        assertNull(decoded.spend.billAdvice)
    }

    @Test fun reservedFundCopyKeepsNewAndOldSnapshotsCompatible() {
        val fund = ReservedFund(
            status = "active",
            cycleStart = "2026-09-01",
            cycleEnd = "2026-09-30",
            occurrenceCount = 2,
            required = 200000.0,
            funded = 150000.0,
            shortfall = 50000.0,
            drawn = 10000.0,
        )
        val line = BillCopy.reservedFundLine(advice.copy(reservedFund = fund))!!
        assertTrue(line.startsWith("Нөөцөлсөн сан: ₮200,000 нөөцлөх шаардлагатай"))
        assertTrue(line.contains("₮150,000 нөөцөлсөн"))
        assertTrue(line.contains("₮50,000 дутуу"))
        assertTrue(line.contains("₮10,000 сангаас татсан"))
        assertNull(BillCopy.reservedFundLine(advice))
        assertTrue(BillCopy.reservedFundLine(advice.copy(reservedFund = ReservedFund()))!!.contains("төсвийн мөчлөг эхлүүлнэ"))
    }
}
