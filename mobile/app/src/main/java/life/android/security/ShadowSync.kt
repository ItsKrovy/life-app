package life.android.security

import android.content.Context
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import life.android.BuildConfig
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.util.concurrent.TimeUnit

@Serializable private class Head(val head: ShadowDocument?, val privateOnly: Boolean = false)
@Serializable private class Receipt(val revision: Int, val digest: String)

internal class ShadowSync(context: Context, private val vault: VaultAccess, private val bearer: String) {
    private val files = DeviceFiles(context, "vault-shadow")
    private val root = context.noBackupFilesDir
    private val http = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).callTimeout(15, TimeUnit.SECONDS).build()
    private val paths = Json.decodeFromString<List<String>>(BuildConfig.SHADOW_PATHS)

    suspend fun run(refreshOnly: Boolean = false, dashboard: PrivateSnapshot? = null): Int {
        check(BuildConfig.SECURITY_V2_VAULT_ENABLED)
        val (account, ticket) = vault.capture()
        val cache = File(root, "shadow-v1-$account.snapshot")
        val pending = File(root, "shadow-v1-$account.pending")
        suspend fun request(path: String, candidate: ShadowDocument? = null): ByteArray {
            currentCoroutineContext().ensureActive()
            vault.checkTicket(ticket)
            val request = Request.Builder().url(BuildConfig.SECURITY_V2_HUB + "/api/security-v2/" + path)
                .withDeviceAuthorization(bearer).header("Cache-Control", "no-store")
            if (candidate != null) request.post(Json.encodeToString(candidate).toRequestBody("application/json".toMediaType()))
            return http.newCall(request.build()).execute().use { response ->
                if (response.code == 401) vault.lockIfCurrent(ticket)
                check(response.isSuccessful)
                val source = checkNotNull(response.body).source()
                check(!source.request(6L * 1024 * 1024 + 1))
                currentCoroutineContext().ensureActive()
                vault.checkTicket(ticket)
                source.readByteArray()
            }
        }
        fun validate(value: ByteArray) {
            val rows = Json.decodeFromString<List<List<String?>>>(value.decodeToString(throwOnInvalidSequence = true))
            require(rows.size == paths.size)
            rows.forEachIndexed { index, row ->
                require(row.size == 2 && row[0] == paths[index])
                row[1]?.let { Json.parseToJsonElement(it) }
            }
        }
        fun verify(head: ShadowDocument, expected: ByteArray? = null): Boolean {
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) check(head.isPrivate())
            val bytes = vault.open(ticket, head)
            try { validate(bytes); return expected == null || bytes.contentEquals(expected) }
            finally { bytes.fill(0) }
        }
        suspend fun fetch(revision: Int? = null): ShadowDocument? {
            val body = request(if (revision == null) "shadow" else "shadow?revision=$revision")
            val reply = Json.decodeFromString<Head>(body.decodeToString())
            val head = reply.head
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) check(reply.privateOnly)
            if (reply.privateOnly) check(head?.isPrivate() == true || (head == null && refreshOnly))
            if (revision != null) check(head?.revision == revision)
            head?.let { verify(it) }
            return head
        }
        suspend fun commit(candidate: ShadowDocument) {
            verify(candidate)
            val receipt = Json.decodeFromString<Receipt>(request("shadow", candidate).decodeToString())
            check(receipt.revision == candidate.revision && receipt.digest == candidate.digest())
            check(fetch(candidate.revision)?.digest() == candidate.digest())
            files.write(cache, Json.encodeToString(candidate))
            files.delete(pending)
        }
        var pin = files.read(cache)?.let { Json.decodeFromString<ShadowDocument>(it) }
        pin?.let { verify(it) }
        if (!refreshOnly) files.read(pending)?.let {
            val next = Json.decodeFromString<ShadowDocument>(it)
            check(pin?.isPrivate() != true || next.isPrivate())
            check(next.digest() == pin?.digest() ||
                (next.revision == (pin?.revision ?: 0) + 1 && next.previous == pin?.digest()))
            commit(next)
            pin = next
        }
        val head = fetch()
        pin?.let { local ->
            var cursor = checkNotNull(head)
            while (cursor.revision > local.revision) {
                val parent = if (cursor.revision == local.revision + 1) local else checkNotNull(fetch(cursor.revision - 1))
                check(cursor.previous == parent.digest() && (!parent.isPrivate() || cursor.isPrivate()))
                cursor = parent
            }
            check(cursor.digest() == local.digest())
        }
        if (head != null && (!refreshOnly || !pending.exists())) files.write(cache, Json.encodeToString(head))
        if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY && dashboard != null) {
            if (head == null) {
                vault.loadFailed(ticket, "Шифрлэсэн бүртгэл олдсонгүй. Web дээр шилжүүлгийн төлөвийг шалгана уу.")
                return 0
            }
            check(head.isPrivate())
            val bytes = vault.open(ticket, head)
            try {
                val snapshot = dashboard.project(bytes)
                currentCoroutineContext().ensureActive()
                vault.present(ticket, snapshot)
            } finally { bytes.fill(0) }
        }
        if (refreshOnly || head?.isPrivate() == true) return head?.revision ?: 0
        check(!BuildConfig.SECURITY_V2_ENCRYPTED_ONLY)
        val source = request("shadow-source")
        try {
            validate(source)
            if (head != null && verify(head, source)) return head.revision
            val next = vault.seal(ticket, source, head)
            check(verify(next, source))
            files.write(pending, Json.encodeToString(next))
            commit(next)
            return next.revision
        } finally { source.fill(0) }
    }
}
