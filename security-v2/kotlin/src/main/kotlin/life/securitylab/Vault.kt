package life.securitylab

import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.generators.PKCS5S2ParametersGenerator
import org.bouncycastle.crypto.params.HKDFParameters
import org.bouncycastle.crypto.params.KeyParameter

object Vault {
    private const val MAX_PLAINTEXT = 65_536
    private const val MAX_ENVELOPE = 19 + ((MAX_PLAINTEXT + 16) * 4 + 2) / 3
    private val validKey = Regex("LA1(?:-[0-9A-F]{5}){8}")
    private val validId = Regex("[a-z0-9-]{1,64}")
    private val base64 = Regex("[A-Za-z0-9_-]*")
    private val random = SecureRandom()

    data class AccountKeys(val authentication: ByteArray, val unlock: ByteArray)

    data class Context(
        val purpose: String, val accountId: String, val recordId: String, val keyEpoch: Int, val revision: Int,
    ) {
        fun aad(): ByteArray {
            require(purpose == "vault-key" || purpose == "balance" || purpose == "document")
            require(validId.matches(accountId) && validId.matches(recordId) && keyEpoch > 0 && revision > 0)
            return listOf("life-security-v2", "1", purpose, accountId, recordId, keyEpoch, revision)
                .joinToString("\n").toByteArray(Charsets.US_ASCII)
        }
    }

    fun encode(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    fun decode(value: String): ByteArray {
        require(base64.matches(value))
        return Base64.getUrlDecoder().decode(value).also { require(encode(it) == value) }
    }

    fun derive(password: String, secretKey: String, salt: ByteArray): AccountKeys {
        require(validKey.matches(secretKey) && salt.size == 16)
        val passwordBytes = password.toByteArray(Charsets.UTF_8)
        try {
            require(passwordBytes.size in 1..1024 && passwordBytes.toString(Charsets.UTF_8) == password)
            val secret = secretKey.substring(4).replace("-", "").chunked(2).map { it.toInt(16).toByte() }.toByteArray()
            try {
                val pbkdf = PKCS5S2ParametersGenerator(SHA256Digest())
                pbkdf.init(passwordBytes, salt, 600_000)
                val stretched = (pbkdf.generateDerivedParameters(256) as KeyParameter).key
                try {
                    fun derivePurpose(purpose: String): ByteArray {
                        val hkdf = HKDFBytesGenerator(SHA256Digest())
                        val info = "life-security-v2/$purpose/v1".toByteArray(Charsets.US_ASCII)
                        hkdf.init(HKDFParameters(stretched, secret, info))
                        return ByteArray(32).also { hkdf.generateBytes(it, 0, it.size) }
                    }
                    return AccountKeys(derivePurpose("auth"), derivePurpose("unlock"))
                } finally {
                    stretched.fill(0)
                }
            } finally {
                secret.fill(0)
            }
        } finally {
            passwordBytes.fill(0)
        }
    }

    fun seal(key: ByteArray, context: Context, plaintext: ByteArray): String {
        require(plaintext.size <= MAX_PLAINTEXT)
        val iv = ByteArray(12).also(random::nextBytes)
        val cipher = cipher(Cipher.ENCRYPT_MODE, key, iv, context)
        return "1.${encode(iv)}.${encode(cipher.doFinal(plaintext))}"
    }

    fun open(key: ByteArray, context: Context, wire: String): ByteArray {
        require(wire.length <= MAX_ENVELOPE)
        val fields = wire.split(".")
        require(fields.size == 3 && fields[0] == "1")
        val iv = decode(fields[1])
        val ciphertext = decode(fields[2])
        require(iv.size == 12 && ciphertext.size in 16..MAX_PLAINTEXT + 16)
        return cipher(Cipher.DECRYPT_MODE, key, iv, context).doFinal(ciphertext)
    }

    private fun cipher(mode: Int, key: ByteArray, iv: ByteArray, context: Context): Cipher {
        require(key.size == 32)
        return Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
            updateAAD(context.aad())
        }
    }
}
