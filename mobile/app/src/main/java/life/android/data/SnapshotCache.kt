package life.android.data

import android.content.Context
import java.io.File
import android.util.AtomicFile

class SnapshotCache(context: Context) {
    private val file = File(context.applicationContext.filesDir, "snapshot-cache.json")

    private val atomic = AtomicFile(file)

    @Synchronized
    fun load(): MobileSnapshot? {
        if (life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY || !file.exists()) return null
        return runCatching {
            val text = atomic.openRead().bufferedReader().use { it.readText() }
            val snapshot = LifeJson.decodeFromString(MobileSnapshot.serializer(), text)
            SnapshotMerge.requireVersion(snapshot)
            SnapshotMerge.dedupe(snapshot)
        }.getOrNull()
    }

    @Synchronized
    fun save(snapshot: MobileSnapshot) {
        if (life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) return
        runCatching {
            val bytes = LifeJson.encodeToString(MobileSnapshot.serializer(), snapshot).toByteArray(Charsets.UTF_8)
            val stream = atomic.startWrite()
            try {
                stream.write(bytes)
                atomic.finishWrite(stream)
            } catch (error: Exception) {
                atomic.failWrite(stream)
                throw error
            }
        }
    }

    @Synchronized
    fun clear() {
        runCatching { atomic.delete() }
    }
}
