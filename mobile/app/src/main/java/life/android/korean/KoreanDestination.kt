package life.android.korean

/** Both onCreate and onNewIntent use the same normalized destination. */
object KoreanDestination {
    fun section(value: String?): String = value?.takeIf { it in listOf("daily", "weekly", "playground", "history", "settings") } ?: "daily"
}
