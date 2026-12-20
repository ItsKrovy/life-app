package life.android.security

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
    private var key: ByteArray? = null
    private var expiry: Job? = null
    private var generation = 0L

    @Synchronized
    fun lock() {
        generation++
        expiry?.cancel()
        expiry = null
        key?.fill(0)
        key = null
        unlocked.value = false
    }

    @Synchronized
    fun begin(): Long {
        lock()
        return generation
    }

    suspend fun finish(attempt: Long, validUntil: Long, candidate: ByteArray) {
        try {
            currentCoroutineContext().ensureActive()
            require(candidate.size == 32)
            synchronized(this) {
                val remaining = minOf(validUntil - now(), 300_000L)
                check(attempt == generation && remaining > 0)
                key = candidate.copyOf()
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
