package life.android.korean

import kotlinx.serialization.Serializable

@Serializable data class KoreanSettings(
    val timezone: String = "Asia/Ulaanbaatar", val pendingTimezone: String? = null, val timezoneEffectiveAt: String? = null,
    val model: String = "openrouter/free", val romanization: Boolean = false,
    val dailyTime: String = "19:00", val weeklyTime: String = "19:00", val openingDay: Int = 7,
    val pendingOpeningDay: Int? = null, val openingEffectiveAt: String? = null,
    val reminders: Boolean = false, val reminderDeviceId: String? = null, val quietStart: String = "22:00", val quietEnd: String = "08:00", val dailyTokenBudget: Int = 60000,
)
@Serializable data class KoreanWord(val id: String, val hangul: String, val meaning: String, val romanization: String = "", val explanation: String = "", val example: String = "", val translation: String = "")
@Serializable data class KoreanConcept(val id: String, val title: String, val explanation: String)
@Serializable data class KoreanQuestion(val id: String, val type: String, val prompt: String, val hint: String = "", val materialIds: List<String> = emptyList(), val maxPoints: Int = 10)
@Serializable data class KoreanFeedback(val questionId: String, val response: String, val corrected: String, val explanation: String, val suggestion: String, val points: Double, val maxPoints: Double, val flawed: Boolean = false, val assisted: Boolean = false, val independentCorrect: Boolean = false)
@Serializable data class KoreanDraft(val answers: Map<String, String> = emptyMap(), val revision: Int = 0)
@Serializable data class KoreanJob(val id: String, val status: String, val error: String? = null, val retryAt: String? = null, val model: String, val attempts: Int = 0)
@Serializable data class KoreanActivity(
    val id: String, val kind: String, val periodKey: String, val timezone: String,
    val opensAt: String, val expiresAt: String, val status: String, val model: String, val revision: Int = 0,
    val words: List<KoreanWord> = emptyList(), val concepts: List<KoreanConcept> = emptyList(),
    val questions: List<KoreanQuestion> = emptyList(), val scope: List<String> = emptyList(), val note: String = "",
    val draft: KoreanDraft = KoreanDraft(), val feedback: List<KoreanFeedback> = emptyList(), val revealed: Map<String, String> = emptyMap(),
    val completedAt: String? = null, val sealedAt: String? = null, val points: Double? = null, val maximumPoints: Double? = null,
    val percentage: Double? = null, val grade: String? = null, val strengths: String = "", val mistakes: String = "", val reviewPlan: String = "",
    val readOnly: Boolean = false, val job: KoreanJob? = null,
) { val pending: Boolean get() = job?.status in listOf("queued", "running", "dispatching") }
@Serializable data class KoreanDashboard(
    val ownerId: String, val generation: Int, val settings: KoreanSettings, val catalog: List<KoreanWord> = emptyList(),
    val dateKey: String, val weekKey: String, val daily: KoreanActivity? = null, val weekly: KoreanActivity? = null,
    val weeklyAvailable: Boolean, val weeklyOpensAt: String, val introducedCount: Int, val completedLessons: Int,
    val usage: Int, val budget: Int, val nextDailyReminder: String, val nextWeeklyReminder: String, val serverTime: String,
)
@Serializable data class KoreanResult(val ok: Boolean, val dashboard: KoreanDashboard? = null, val activity: KoreanActivity? = null, val history: List<KoreanActivity>? = null, val export: String? = null, val error: String? = null, val code: String? = null, val status: Int? = null)
@Serializable data class KoreanOperation(
    val action: String, val activityId: String? = null, val kind: String? = null, val revision: Int? = null,
    val questionId: String? = null, val answer: String? = null, val answers: Map<String, String>? = null,
    val key: String? = null, val model: String? = null, val settings: KoreanSettings? = null,
    val materialIds: List<String>? = null, val confirm: Boolean? = null, val deviceId: String? = null, val reminderKey: String? = null,
)
