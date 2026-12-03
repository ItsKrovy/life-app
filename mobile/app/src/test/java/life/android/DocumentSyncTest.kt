package life.android

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import life.android.realtime.DocumentSync
import org.junit.Assert.assertEquals
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class DocumentSyncTest {
    @Test fun desktopCommandsRefreshOnlyRemoteControlsAndDeduplicate() = runTest {
        var desktopReads = 0
        var dashboardReads = 0
        val sync = DocumentSync(this) { paths ->
            if (paths == null || paths.any { it in DocumentSync.SNAPSHOT_DOCUMENTS }) dashboardReads++
            if (paths == null || "desktop/data.json" in paths) desktopReads++
        }
        repeat(4) { sync.changed("desktop/data.json", "command-id") }
        advanceTimeBy(300); runCurrent()
        assertEquals(1, desktopReads)
        assertEquals(0, dashboardReads)
        advanceTimeBy(60_000); runCurrent()
        assertEquals(1, desktopReads)
        sync.cancel()
    }
    @Test fun fastingChangesDoNotAlsoLoadTheDashboardAndDuplicateEventsStayIdle() = runTest {
        var dashboardReads = 0
        var fastingReads = 0
        val sync = DocumentSync(this) { paths ->
            if (paths == null || paths.any { it in DocumentSync.SNAPSHOT_DOCUMENTS }) dashboardReads++
            if (paths == null || "fasting/data.json" in paths) fastingReads++
        }
        repeat(5) { sync.changed("fasting/data.json", "same-fast-change") }
        advanceTimeBy(300); runCurrent()
        assertEquals(0, dashboardReads)
        assertEquals(1, fastingReads)
        advanceTimeBy(3 * 60 * 60_000); runCurrent()
        assertEquals(0, dashboardReads)
        assertEquals(1, fastingReads)
        sync.changed("status/data.json", "heater-change")
        advanceTimeBy(300); runCurrent()
        assertEquals(1, dashboardReads)
        assertEquals(1, fastingReads)
        sync.cancel()
    }

    @Test fun batchesChangedDocumentsWithoutIdlePolling() = runTest {
        val reads = mutableListOf<Set<String>?>()
        val sync = DocumentSync(this) { reads.add(it) }
        sync.changed("spend/data.json", "expense-1")
        sync.changed("spend/data.json", "expense-1")
        sync.changed("korean/data.json", "grades-1")
        sync.changed("invalid/path", "invalid")
        advanceTimeBy(300); runCurrent()
        assertEquals(listOf(setOf("spend/data.json", "korean/data.json")), reads)
        advanceTimeBy(60 * 60_000); runCurrent()
        assertEquals(1, reads.size)
        sync.cancel()
    }

    @Test fun changesDuringAReadGetATrailingPassAndReconnectCatchesUp() = runTest {
        val pending = CompletableDeferred<Unit>()
        val reads = mutableListOf<Set<String>?>()
        val sync = DocumentSync(this) { paths -> reads.add(paths); if (reads.size == 1) pending.await() }
        sync.changed("status/data.json", "heater-1")
        advanceTimeBy(300); runCurrent()
        sync.changed("status/data.json", "heater-2")
        advanceTimeBy(300); runCurrent()
        assertEquals(1, reads.size)
        pending.complete(Unit); runCurrent()
        advanceTimeBy(300); runCurrent()
        assertEquals(2, reads.size)
        sync.reconnect(); sync.reconnect()
        advanceTimeBy(300); runCurrent()
        assertEquals(null, reads.last())
        assertEquals(3, reads.size)
        sync.reconnect(); sync.cancel()
        advanceTimeBy(300); runCurrent()
        assertEquals(3, reads.size)
    }

    @Test fun oneOperationCanInvalidateSpendHistoryAndInbox() = runTest {
        val reads = mutableListOf<Set<String>?>()
        val sync = DocumentSync(this) { reads.add(it) }
        val paths = setOf("spend/data.json", "quick-command/data.json", "life-inbox/data.json")
        repeat(2) { paths.forEach { path -> sync.changed(path, "a-shared-operation-id") } }
        advanceTimeBy(300)
        runCurrent()
        assertEquals(listOf(paths), reads)
        sync.cancel()
    }
}
