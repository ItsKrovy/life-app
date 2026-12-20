package life.android.security

import kotlinx.serialization.Serializable
import life.securitylab.Vault
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID

private const val CHUNK = 65_536
private fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
private fun hash(text: String) = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.US_ASCII)).hex()

@Serializable
internal data class ShadowDocument(
    val version: Int, val kind: String, val recordId: String, val keyEpoch: Int, val revision: Int,
    val operationId: String, val previous: String?, val batchId: String, val parts: List<String>,
) {
    init {
        require(version == 1 && keyEpoch == 1 && revision > 0)
        require((kind == "workspace" && (recordId == "life" || isPrivate())) ||
            (kind == "sms" && recordId == "inbox" && revision == 1 && parts.size == 1))
        require(operationId.matches(Regex("[A-Za-z0-9_-]{16,100}")) && batchId.matches(Regex("[a-f0-9]{32}")))
        require(if (revision == 1) previous == null else previous?.matches(Regex("[a-f0-9]{64}")) == true)
        require(parts.size in 1..64)
    }

    fun isPrivate() = recordId == "life-private"

    fun digest() = hash(parts.joinToString("\n"))

    private fun context(account: String, index: Int): Vault.Context {
        val id = hash(listOf("life-shadow", version, kind, recordId, operationId, previous ?: "-", batchId, index, parts.size)
            .joinToString("\n"))
        return Vault.Context("document", account, id, keyEpoch, revision)
    }

    fun open(key: ByteArray, account: String): ByteArray {
        val output = ByteArray(parts.size * CHUNK)
        val nonces = mutableSetOf<String>()
        var offset = 0
        try {
            parts.forEachIndexed { index, wire ->
                require(wire.length >= 20 && nonces.add(wire.substring(2, 18)))
                val bytes = Vault.open(key, context(account, index), wire)
                try {
                    require(bytes.isNotEmpty() && (index == parts.lastIndex || bytes.size == CHUNK))
                    bytes.copyInto(output, offset)
                    offset += bytes.size
                } finally { bytes.fill(0) }
            }
            return output.copyOf(offset)
        } finally { output.fill(0) }
    }

    companion object {
        fun sealSms(key: ByteArray, account: String, operation: String, input: ByteArray): ShadowDocument {
            require(input.size in 1..CHUNK)
            val header = ShadowDocument(1, "sms", "inbox", 1, 1, operation, null,
                ByteArray(16).also(SecureRandom()::nextBytes).hex(), listOf(""))
            return header.copy(parts = listOf(Vault.seal(key, header.context(account, 0), input)))
        }

        fun seal(key: ByteArray, account: String, input: ByteArray, parent: ShadowDocument?): ShadowDocument {
            require(parent?.isPrivate() != true)
            require(input.size in 1..64 * CHUNK)
            val count = (input.size + CHUNK - 1) / CHUNK
            val header = ShadowDocument(1, "workspace", "life", 1, Math.addExact(parent?.revision ?: 0, 1),
                UUID.randomUUID().toString(), parent?.digest(), ByteArray(16).also(SecureRandom()::nextBytes).hex(),
                List(count) { "" })
            return header.copy(parts = List(count) { i ->
                val part = input.copyOfRange(i * CHUNK, minOf((i + 1) * CHUNK, input.size))
                try { Vault.seal(key, header.context(account, i), part) } finally { part.fill(0) }
            })
        }
    }
}
