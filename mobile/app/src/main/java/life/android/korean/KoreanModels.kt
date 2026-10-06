package life.android.korean
import kotlinx.serialization.Serializable
@Serializable data class KoreanGrade(val week: String, val score: Double, val total: Double, val notes: String = "")
@Serializable data class KoreanData(val updatedAt: String = "", val grades: List<KoreanGrade> = emptyList())
@Serializable data class KoreanOperation(val action: String = "read", val updatedAt: String = "", val grade: KoreanGrade? = null)
@Serializable data class KoreanResult(val ok: Boolean = false, val data: KoreanData? = null, val error: String? = null)
data class KoreanState(val data: KoreanData = KoreanData(), val busy: Boolean = false, val loaded: Boolean = false, val error: String? = null)
