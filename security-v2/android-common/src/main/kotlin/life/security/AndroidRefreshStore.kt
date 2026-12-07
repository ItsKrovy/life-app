package life.security

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class AndroidRefreshStore(context: Context, namespace: String, legacyStaging: Boolean = false) {
    private val alias = if (legacyStaging) "life-security-staging-refresh-v1" else "$namespace/refresh/v1"
    private val storage = AtomicFile(File(context.noBackupFilesDir, if (legacyStaging) "refresh-v1" else "$namespace-refresh-v1"))
    private val keys by lazy { KeyStore.getInstance("AndroidKeyStore").apply { load(null) } }
    private val aad = "$namespace/refresh/v1".toByteArray(Charsets.US_ASCII)

    fun exists(): Boolean = storage.baseFile.isFile

    fun read(): String? {
        val encrypted = try { storage.readFully() } catch (_: java.io.FileNotFoundException) { return null }
        if (encrypted.size != 12 + 43 + 16) throw IllegalStateException("Invalid device refresh")
        val key = keys.getKey(alias, null) as? SecretKey ?: throw IllegalStateException("Missing device key")
        return Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, encrypted, 0, 12))
            updateAAD(aad)
            val bytes = doFinal(encrypted, 12, encrypted.size - 12)
            try { bytes.toString(Charsets.US_ASCII) } finally { bytes.fill(0) }
        }
    }

    fun write(refresh: String) {
        require(refresh.length == 43)
        val key = keys.getKey(alias, null) as? SecretKey ?: KeyGenerator.getInstance("AES", "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
        val bytes = refresh.toByteArray(Charsets.US_ASCII)
        try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            cipher.updateAAD(aad)
            val sealed = cipher.iv + cipher.doFinal(bytes)
            val stream = storage.startWrite()
            try {
                stream.write(sealed)
                storage.finishWrite(stream)
            } catch (error: Exception) {
                storage.failWrite(stream)
                throw error
            }
        } finally {
            bytes.fill(0)
        }
    }

    fun clear() { storage.delete() }
}
