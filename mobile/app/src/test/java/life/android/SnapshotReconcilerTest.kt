package life.android

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import life.android.data.SnapshotReconciler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class SnapshotReconcilerTest {
    @Test
    fun subscriptionAndDocumentChangesShareOneRefresh() = runTest {
        var reads = 0
        val reconciler = SnapshotReconciler(backgroundScope) { reads++ }
        reconciler.request() // subscription catches settings changed while offline
        runCurrent()
        advanceTimeBy(1_000)
        repeat(10) { reconciler.request() }
        advanceTimeBy(1_500)
        runCurrent()
        assertEquals(1, reads)
        advanceTimeBy(10_000)
        assertEquals(1, reads)
    }

    @Test
    fun changesDuringRefreshFinishThatReadThenFetchAgain() = runTest {
        val response = CompletableDeferred<Unit>()
        var reads = 0
        var completed = 0
        var cancelled = false
        val reconciler = SnapshotReconciler(backgroundScope) {
            reads++
            try {
                if (reads == 1) response.await()
                completed++
            } finally {
                if (!response.isCompleted) cancelled = true
            }
        }
        reconciler.request()
        runCurrent()
        advanceTimeBy(2_500)
        runCurrent()
        assertEquals(1, reads)
        repeat(10) { reconciler.request() }
        runCurrent()
        assertFalse(cancelled)
        assertEquals(0, completed)
        response.complete(Unit)
        runCurrent()
        assertEquals(1, completed)
        advanceTimeBy(2_500)
        runCurrent()
        assertEquals(2, reads)
        assertEquals(2, completed)
        advanceTimeBy(10_000)
        assertEquals(2, reads)
    }

    @Test
    fun signingOutDiscardsPendingRefreshAndNewSessionCanRefresh() = runTest {
        var reads = 0
        val reconciler = SnapshotReconciler(backgroundScope) { reads++ }
        reconciler.request()
        runCurrent()
        reconciler.cancel()
        advanceTimeBy(3_000)
        assertEquals(0, reads)
        reconciler.request()
        runCurrent()
        advanceTimeBy(2_500)
        runCurrent()
        assertEquals(1, reads)
    }
}
