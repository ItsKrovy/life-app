package life.android.data

import android.content.Context
import java.io.File

class SnapshotCache(context: Context) {
    private val file = File(context.applicationContext.filesDir, "snapshot-cache.json")

    fun load(): MobileSnapshot? {
        if (!file.exists()) return null
        return runCatching {
            val text = file.readText()
            val snapshot = LifeJson.decodeFromString(MobileSnapshot.serializer(), text)
            SnapshotMerge.requireVersion(snapshot)
            snapshot
        }.getOrNull()
    }

    fun save(snapshot: MobileSnapshot) {
        runCatching {
            file.writeText(LifeJson.encodeToString(MobileSnapshot.serializer(), snapshot))
        }
    }

    fun clear() {
        runCatching { file.delete() }
    }
}
