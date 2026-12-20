package life.android.work

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import life.android.data.LifeJson
import life.android.data.SmsPayload
import life.android.security.DeviceFiles
import java.io.File
import java.util.UUID

@Serializable
internal data class PendingSms(
    val baseUrl: String,
    val device: String?,
    val captureId: String,
    val payload: SmsPayload,
    val protectedBank: Boolean = false,
    val sealed: life.android.security.ShadowDocument? = null,
    val viaBalanceRefresh: Boolean = false,
)

internal class SmsOutbox(context: Context) {
    private val directory = File(context.noBackupFilesDir, "sms-outbox-v2")
    private val files = DeviceFiles(context, "sms-outbox")
    private val heldDirectory = File(directory, "held")
    private val heldCount = MutableStateFlow(0)
    val held = heldCount.asStateFlow()
    private val oldDirectory = File(context.noBackupFilesDir, "sms-outbox")

    fun add(entry: PendingSms): String = UUID.randomUUID().toString().also { write(it, entry) }

    fun stageProtected(id: String, entry: PendingSms, encrypted: life.android.security.ShadowDocument) {
        check(validId(id) && encrypted.operationId == id && encrypted.kind == "sms")
        write(id, entry.copy(protectedBank = true, sealed = encrypted))
    }

    private fun write(id: String, entry: PendingSms) {
        check(directory.isDirectory || directory.mkdirs() || directory.isDirectory)
        files.write(File(directory, id), LifeJson.encodeToString(PendingSms.serializer(), entry))
    }

    fun read(id: String): PendingSms? =
        files.read(File(directory, id))?.let { LifeJson.decodeFromString(PendingSms.serializer(), it) }

    fun remove(id: String) = files.delete(File(directory, id))

    fun hold(id: String) {
        val file = File(directory, id)
        check(heldDirectory.isDirectory || heldDirectory.mkdir() || heldDirectory.isDirectory)
        check(!file.exists() || file.renameTo(File(heldDirectory, id)))
        updateHeldCount()
    }

    fun updateHeldCount() { heldCount.value = heldDirectory.list()?.size ?: 0 }

    fun pendingIds(): List<String> = directory.list()?.filter(::validId).orEmpty()

    // Keep the legacy WorkManager request's original server and device binding.
    // The deterministic ID also makes the migration safe across interruptions.
    fun migrate(name: String, baseUrl: String, device: String?, captureId: String): String? {
        if (!name.matches(Regex("sms-[a-zA-Z0-9-]+\\.json"))) return null
        val id = UUID.nameUUIDFromBytes(name.toByteArray()).toString()
        val file = File(oldDirectory, name)
        if (!file.isFile) return id
        val payload = LifeJson.decodeFromString(SmsPayload.serializer(), file.readText())
        write(id, PendingSms(baseUrl, device, captureId, payload))
        file.delete()
        return id
    }

    companion object {
        private val idPattern = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
        fun validId(id: String): Boolean = id.matches(idPattern)
    }
}
