package life.android.security

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class DeviceFiles(context: Context, domain: String) {
    private val alias = "${context.packageName}/$domain/v1"
    private val keys by lazy { KeyStore.getInstance("AndroidKeyStore").apply { load(null) } }

    private fun cipher(file: File, iv: ByteArray? = null): Cipher {
        val key = keys.getKey(alias, null) as? SecretKey ?: run {
            check(iv == null) { "Missing device storage key" }
            KeyGenerator.getInstance("AES", "AndroidKeyStore").apply {
                init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setKeySize(256)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build())
            }.generateKey()
        }
        return Cipher.getInstance("AES/GCM/NoPadding").apply {
            if (iv == null) init(Cipher.ENCRYPT_MODE, key)
            else init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            updateAAD("$alias/${file.name}".toByteArray())
        }
    }

    fun read(file: File): String? = readBytes(file)?.let {
        try { it.decodeToString() } finally { it.fill(0) }
    }

    @Synchronized
    fun readBytes(file: File, binding: ByteArray? = null): ByteArray? {
        val bytes = try { AtomicFile(file).readFully() } catch (error: FileNotFoundException) {
            if (file.exists()) throw error
            return null
        }
        check(bytes.size >= 28) { "Invalid device storage record" }
        return cipher(file, bytes.copyOfRange(0, 12)).apply {
            if (binding != null) updateAAD(binding)
        }.doFinal(bytes, 12, bytes.size - 12)
    }

    fun write(file: File, value: String) {
        val bytes = value.toByteArray()
        try { writeBytes(file, bytes) } finally { bytes.fill(0) }
    }

    @Synchronized
    fun writeBytes(file: File, value: ByteArray, binding: ByteArray? = null) {
        val cipher = cipher(file)
        if (binding != null) cipher.updateAAD(binding)
        val bytes = cipher.iv + cipher.doFinal(value)
        val atomic = AtomicFile(file)
        val stream = atomic.startWrite()
        try {
            stream.write(bytes)
            atomic.finishWrite(stream)
        } catch (error: Exception) {
            atomic.failWrite(stream)
            throw error
        }
    }

    @Synchronized
    fun delete(file: File) = AtomicFile(file).delete()
}
