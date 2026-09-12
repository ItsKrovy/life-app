package life.android.data

data class ExpenseToast(
    val expense: Expense,
    val category: CategoryInfo,
)

enum class LiveStatus { Connecting, Live, Polling, Offline }

sealed interface LifeState {
    data object Booting : LifeState
    data object NeedsSecret : LifeState
    data object Unlocking : LifeState
    data class UnlockFailed(
        val message: String,
        val wrongSecret: Boolean,
    ) : LifeState

    data class Loading(val cached: MobileSnapshot?) : LifeState

    data class Ready(
        val snapshot: MobileSnapshot,
        val fromCache: Boolean,
        val live: LiveStatus,
        val lastError: String? = null,
        val highlightedIds: Set<String> = emptySet(),
    ) : LifeState

    data class Failed(
        val message: String,
        val cached: MobileSnapshot?,
        val unauthorized: Boolean,
        val serverDown: Boolean,
    ) : LifeState
}

fun LifeState.snapshotOrNull(): MobileSnapshot? = when (this) {
    is LifeState.Ready -> snapshot
    is LifeState.Loading -> cached
    is LifeState.Failed -> cached
    else -> null
}

fun LifeState.liveOrNull(): LiveStatus? = when (this) {
    is LifeState.Ready -> live
    else -> null
}
