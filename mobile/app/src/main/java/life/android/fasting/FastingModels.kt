package life.android.fasting

import java.time.Instant
import java.time.ZoneId
import java.util.Locale
import kotlinx.serialization.Serializable

@Serializable data class FastingVersion(val generation: String, val revision: Int)

fun fastingNeedsRefresh(local: FastingVersion?, remote: FastingVersion?, pending: Boolean): Boolean =
    pending || (local != null && local != remote)

@Serializable
data class FastingCheckIn(
    val id: String,
    val at: String,
    val hunger: Int? = null,
    val energy: Int? = null,
    val mood: String? = null,
)

@Serializable
data class FastingSession(
    val id: String,
    val startedAt: String,
    val plannedDurationSeconds: Long?,
    val endedAt: String? = null,
    val startTimeZone: String,
    val createdAt: String = startedAt,
    val updatedAt: String = startedAt,
    val deletedAt: String? = null,
    val note: String = "",
    val checkIns: List<FastingCheckIn> = emptyList(),
    val remindersMuted: Boolean = false,
) {
    fun elapsed(now: Long): Long =
        ((Instant.parse(endedAt ?: Instant.ofEpochMilli(now).toString()).toEpochMilli() -
                Instant.parse(startedAt).toEpochMilli()) / 1000)
            .coerceAtLeast(0)

    fun plannedEnd(): Long? =
        plannedDurationSeconds?.let { Instant.parse(startedAt).toEpochMilli() + it * 1000 }

    fun startDate(): String =
        Instant.parse(startedAt).atZone(ZoneId.of(startTimeZone)).toLocalDate().toString()
}

@Serializable
data class FastingSettings(
    val goalReminder: Boolean = true,
    val milestoneReminders: Boolean = false,
    val checkInReminders: Boolean = false,
    val quietStart: String = "22:00",
    val quietEnd: String = "08:00",
    val defaultDurationSeconds: Long? = null,
    val lockScreenDetails: Boolean = false,
)

@Serializable data class FutureReminder(val id: String, val at: String)

@Serializable
data class FastingData(
    val version: Int = 1,
    val updatedAt: String = "1970-01-01T00:00:00.000Z",
    val sessions: List<FastingSession> = emptyList(),
    val settings: FastingSettings = FastingSettings(),
    val futureReminder: FutureReminder? = null,
) {
    fun active() = sessions.firstOrNull { it.endedAt == null && it.deletedAt == null }
}

@Serializable
data class FastingSnapshot(
    val active: FastingSession? = null,
    val latest: FastingSession? = null,
    val settings: FastingSettings = FastingSettings(),
    val futureReminder: FutureReminder? = null,
    val version: FastingVersion? = null,
    val serverTime: String = "",
    val catalogVersion: Int = 1,
)

@Serializable
data class FastingResult(
    val ok: Boolean = false,
    val data: FastingData? = null,
    val version: FastingVersion? = null,
    val serverTime: String = "",
    val catalogVersion: Int = 1,
    val error: String? = null,
    val conflict: Boolean = false,
)

@Serializable
data class FastingSource(
    val id: String,
    val institution: String,
    val title: String,
    val url: String,
    val publishedOn: String? = null,
    val reviewedOn: String,
)

@Serializable
data class FastingEvidenceRow(val duration: String, val evidence: String)

internal val fastingReadingCheckpointMinutes = listOf(240L, 720, 1080, 1440, 2160, 2880, 4320, 7200)

@Serializable
data class FastingCard(
    val id: String,
    val kind: String,
    val deliveryCheckpointMinutes: Long,
    val title: String,
    val body: String,
    val tryThis: String,
    val fact: String,
    val sourceIds: List<String>,
    val scope: String,
    val evidenceNote: String,
    val reviewedOn: String,
    val contentVersion: Int,
    val timeRangeLabel: String? = null,
    val highlights: List<String> = emptyList(),
    val evidenceRows: List<FastingEvidenceRow> = emptyList(),
)

@Serializable
data class FastingCatalog(
    val version: Int,
    val reviewStatus: String,
    val sources: List<FastingSource>,
    val timelineIds: List<String>,
    val cards: List<FastingCard>,
) {
    fun timeline() = timelineIds.map { id -> cards.first { it.id == id } }

    fun current(seconds: Long) =
        timeline().lastOrNull { it.deliveryCheckpointMinutes * 60 <= seconds } ?: timeline().first()
}

fun fastingDuration(seconds: Long): String {
    val m = seconds.coerceAtLeast(0) / 60
    val h = m / 60
    return if (h >= 24) String.format(Locale.ROOT, "%d хоног %02d цаг %02d мин", h / 24, h % 24, m % 60)
    else String.format(Locale.ROOT, "%02d цаг %02d мин", h, m % 60)
}

fun fastingPlanLabel(seconds: Long?): String =
    seconds?.let { "${fastingDuration(it)} · төлөвлөсөн" } ?: "Марафон · хугацаагүй"

fun fastingCountdown(session: FastingSession?, now: Long): String? {
    if (session == null || session.endedAt != null || session.deletedAt != null) return null
    val elapsed = runCatching { session.elapsed(now) }.getOrNull() ?: return null
    val minutes =
        session.plannedDurationSeconds?.let { ((it - elapsed).coerceAtLeast(0) + 59) / 60 }
            ?: (elapsed / 60)
    return String.format(
        Locale.ROOT,
        "%02d:%02d:%02d",
        minutes / 1440,
        minutes / 60 % 24,
        minutes % 60,
    )
}

/** Keep explicit nulls required by the shared settings contract. */
fun fastingSettingsPayload(settings: FastingSettings): kotlinx.serialization.json.JsonObject {
    val encoded =
        life.android.data.LifeJson.encodeToJsonElement(FastingSettings.serializer(), settings)
            as kotlinx.serialization.json.JsonObject
    return kotlinx.serialization.json.JsonObject(
        encoded +
            ("defaultDurationSeconds" to
                (settings.defaultDurationSeconds?.let {
                    kotlinx.serialization.json.JsonPrimitive(it)
                } ?: kotlinx.serialization.json.JsonNull))
    )
}
