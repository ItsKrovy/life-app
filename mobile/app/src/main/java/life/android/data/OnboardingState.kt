package life.android.data

internal enum class SetupStep { CONNECTION, SMS, NOTIFICATIONS, COMMANDS, DESKTOP, REVIEW }

internal data class OnboardingState(
    val step: SetupStep? = SetupStep.SMS,
    val skipped: Set<SetupStep> = emptySet(),
) {
    fun next(skip: Boolean = false): OnboardingState {
        val current = step ?: return this
        return OnboardingState(
            SetupStep.entries.getOrNull(current.ordinal + 1),
            if (skip) skipped + current else skipped - current,
        )
    }

    fun back(): OnboardingState = copy(step = step?.let { SetupStep.entries.getOrNull(it.ordinal - 1) ?: it })

    companion object {
        const val VERSION = 1

        fun initial(existingCredentials: Boolean) =
            OnboardingState(step = if (existingCredentials) null else SetupStep.SMS)
    }
}
