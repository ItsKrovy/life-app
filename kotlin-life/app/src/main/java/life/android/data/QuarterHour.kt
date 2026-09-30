package life.android.data

object QuarterHour {
    const val INTERVAL_MS = 15 * 60_000L
    fun next(now: Long): Long = (now / INTERVAL_MS + 1) * INTERVAL_MS
    fun slot(now: Long): Long = now / INTERVAL_MS
    // Skip delayed work instead of starting an off-grid polling cadence.
    fun inWindow(now: Long): Boolean = now % INTERVAL_MS < 60_000L
}
