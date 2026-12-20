package life.android.security

import life.android.data.LifeState
import life.android.data.LiveStatus
import life.android.data.MobileSnapshot
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import life.securitylab.Vault

@Serializable
internal class VaultResponse(val salt: String, val vault: WrappedVault?)

@Serializable
internal class WrappedVault(
    val accountId: String,
    val revision: Int,
    val wrappedKey: String,
    val recoveryWrappedKey: String,
) {
    init {
        require(accountId.matches(Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")) && revision > 0)
    }
}

internal fun WrappedVault.deviceBinding(issuer: String, hub: String, device: String, publicKey: String, salt: String): ByteArray =
    java.security.MessageDigest.getInstance("SHA-256").digest(kotlinx.serialization.json.Json.encodeToString(
        listOf(issuer, hub, device, publicKey, salt, accountId, revision.toString(), wrappedKey),
    ).encodeToByteArray())

// These inputs are never serialized or included in a request.
internal sealed interface VaultInput {
    class Credential(val password: String, val secretKey: String) : VaultInput
    class Recovery(val key: String) : VaultInput
}

internal fun WrappedVault.unwrap(input: VaultInput, salt: String): ByteArray {
    val recovery = input is VaultInput.Recovery
    val context = Vault.Context("vault-key", accountId, if (recovery) "recovery" else "credential",
        keyEpoch = 1, revision = if (recovery) 1 else revision)
    val envelope = if (recovery) recoveryWrappedKey else wrappedKey
    require(envelope.length == 83)
    val wrappingKey = when (input) {
        is VaultInput.Credential -> Vault.derive(input.password, input.secretKey, Vault.decode(salt)).run {
            authentication.fill(0)
            unlock
        }
        is VaultInput.Recovery -> {
            require(input.key.startsWith("LV1-") && input.key.length == 47)
            Vault.decode(input.key.substring(4))
        }
    }
    return try {
        Vault.open(wrappingKey, context, envelope)
    } finally {
        wrappingKey.fill(0)
    }
}

/** Lock invalidates unfinished network reads and derivations as well as the current key. */
internal class VaultAccess(private val scope: CoroutineScope, private val now: () -> Long) {
    private val unlocked = MutableStateFlow(false)
    val isUnlocked = unlocked.asStateFlow()
    private val display = MutableStateFlow<LifeState>(LifeState.Booting)
    val dashboard = display.asStateFlow()

    @Synchronized
    fun present(ticket: Long, snapshot: MobileSnapshot) {
        checkTicket(ticket)
        display.value = LifeState.Ready(snapshot, fromCache = false, live = LiveStatus.Manual)
    }

    @Synchronized
    fun loadFailed(ticket: Long, message: String) {
        if (generation != ticket || !unlocked.value) return
        display.value = (display.value as? LifeState.Ready)?.copy(lastError = message, live = LiveStatus.Offline)
            ?: LifeState.Failed(message, cached = null, unauthorized = false, serverDown = false)
    }

    private var key: ByteArray? = null
    private var readProtected: (() -> ByteArray)? = null

    val remembered get() = synchronized(this) { readProtected != null }

    @Synchronized
    fun pause() {
        if (key != null) lock()
    }

    @Synchronized
    fun lockIfCurrent(ticket: Long) {
        if (ticket == generation) lock()
    }

    private inline fun <T> useKey(block: (ByteArray) -> T): T {
        val temporary = readProtected?.invoke() ?: return block(checkNotNull(key))
        try {
            require(temporary.size == 32)
            return block(temporary)
        } finally { temporary.fill(0) }
    }
    private var account: String? = null
    private var deadline = 0L
    private var expiry: Job? = null
    private var generation = 0L

    @Synchronized
    fun lock() {
        generation++
        expiry?.cancel()
        expiry = null
        key?.fill(0)
        key = null
        readProtected = null
        account = null
        display.value = LifeState.Booting
        unlocked.value = false
    }

    @Synchronized
    fun begin(): Long {
        lock()
        return generation
    }

    @Synchronized
    fun capture(): Pair<String, Long> {
        checkTicket(generation)
        return checkNotNull(account) to generation
    }

    @Synchronized
    fun checkTicket(ticket: Long) {
        if (now() >= deadline) lock()
        check(generation == ticket && unlocked.value)
    }

    @Synchronized
    fun open(ticket: Long, head: ShadowDocument): ByteArray {
        checkTicket(ticket)
        require(head.kind == "workspace")
        val bytes = useKey { head.open(it, checkNotNull(account)) }
        try { checkTicket(ticket); return bytes } catch (error: Exception) { bytes.fill(0); throw error }
    }

    @Synchronized
    fun seal(ticket: Long, source: ByteArray, parent: ShadowDocument?): ShadowDocument {
        checkTicket(ticket)
        return useKey { ShadowDocument.seal(it, checkNotNull(account), source, parent) }.also { checkTicket(ticket) }
    }

    @Synchronized
    fun protectSms(operation: String, bytes: ByteArray, saved: ShadowDocument?): ShadowDocument {
        val (id, ticket) = capture()
        return useKey { active ->
            val encrypted = saved ?: ShadowDocument.sealSms(active, id, operation, bytes)
            require(encrypted.kind == "sms" && encrypted.operationId == operation)
            val verified = encrypted.open(active, id)
            try { check(verified.contentEquals(bytes)) } finally { verified.fill(0) }
            checkTicket(ticket)
            encrypted
        }
    }

    suspend fun finish(attempt: Long, validUntil: Long, candidate: ByteArray, accountId: String? = null,
        protect: ((ByteArray) -> (() -> ByteArray))? = null) {
        try {
            currentCoroutineContext().ensureActive()
            require(candidate.size == 32)
            synchronized(this) {
                check(attempt == generation && validUntil > now())
                val reader = protect?.invoke(candidate)
                deadline = if (reader == null) minOf(validUntil, now() + 300_000L) else validUntil
                val remaining = deadline - now()
                check(remaining > 0)
                readProtected = reader
                if (reader == null) key = candidate.copyOf()
                account = accountId
                unlocked.value = true
                expiry = scope.launch {
                    delay(remaining)
                    synchronized(this@VaultAccess) {
                        if (generation == attempt) lock()
                    }
                }
            }
        } finally {
            candidate.fill(0)
        }
    }
}
