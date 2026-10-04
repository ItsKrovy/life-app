package life.android.korean

import android.content.Context
import android.util.AtomicFile
import kotlinx.serialization.Serializable
import life.android.data.LifeJson
import java.io.File

@Serializable data class KoreanLocalDraft(val ownerId: String, val generation: Int, val activityId: String, val revision: Int, val answers: Map<String, String>)
/** App-private, atomic, excluded from backups. Only sanitized data and drafts. */
class KoreanCache(context: Context) {
    private val directory = File(context.noBackupFilesDir, "korean").apply { mkdirs() }
    private fun read(name: String): String? = runCatching { AtomicFile(File(directory, name)).openRead().bufferedReader().use { it.readText() } }.getOrNull()
    private fun write(name: String, raw: String) {
        directory.mkdirs()
        val atomic = AtomicFile(File(directory, name)); val stream = atomic.startWrite()
        try { stream.write(raw.toByteArray()); atomic.finishWrite(stream) } catch (e: Exception) { atomic.failWrite(stream); throw e }
    }
    @Synchronized fun dashboard(): KoreanDashboard? = read("dashboard.json")?.let { runCatching { LifeJson.decodeFromString(KoreanDashboard.serializer(), it) }.getOrNull() }
    @Synchronized fun saveDashboard(d: KoreanDashboard) {
        val previous = dashboard()
        if (previous != null && (previous.ownerId != d.ownerId || previous.generation != d.generation)) clear()
        write("dashboard.json", LifeJson.encodeToString(KoreanDashboard.serializer(), d))
    }
    @Synchronized fun draft(d: KoreanDashboard, a: KoreanActivity): KoreanLocalDraft? = read("draft-${a.id}.json")?.let {
        runCatching { LifeJson.decodeFromString(KoreanLocalDraft.serializer(), it) }.getOrNull()?.takeIf { v -> v.ownerId == d.ownerId && v.generation == d.generation }
    }
    @Synchronized fun saveDraft(d: KoreanDashboard, a: KoreanActivity, answers: Map<String, String>) = write("draft-${a.id}.json", LifeJson.encodeToString(KoreanLocalDraft.serializer(), KoreanLocalDraft(d.ownerId, d.generation, a.id, a.revision, answers)))
    @Synchronized fun removeDraft(id: String) { AtomicFile(File(directory, "draft-$id.json")).delete() }
    @Synchronized fun clear() { directory.listFiles()?.forEach { it.delete() } }
}
