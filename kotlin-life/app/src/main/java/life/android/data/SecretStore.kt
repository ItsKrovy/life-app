package life.android.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.io.File
import java.security.KeyStore

/**
 * Encrypted MOBILE_SECRET. Creation, read, and write must never crash the process:
 * a corrupt Tink keyset after the first save is a common crash-loop on EncryptedSharedPreferences.
 */
class SecretStore(context: Context) {
    private val app = context.applicationContext
    private val lock = Any()
    private var prefs: SharedPreferences? = null

    fun hasSecret(): Boolean = !get().isNullOrBlank()

    fun get(): String? = read(KEY)

    fun save(secret: String) = write(KEY, secret)

    fun clear() = remove(KEY)

    fun hasSMSSecret(): Boolean = !getSmsSecret().isNullOrBlank()

    fun getSmsSecret(): String? = read(SMS_KEY)

    fun saveSmsSecret(secret: String) = write(SMS_KEY, secret)

    fun clearSmsSecret() = remove(SMS_KEY)

    private fun read(key: String): String? = synchronized(lock) {
        val store = store() ?: return null
        return try {
            store.getString(key, null)?.trim()?.takeIf { it.isNotEmpty() }
        } catch (_: Throwable) {
            resetLocked()
            null
        }
    }

    private fun write(key: String, secret: String) {
        val trimmed = secret.trim()
        if (trimmed.isEmpty()) return
        synchronized(lock) {
            val store = store() ?: return
            try {
                store.edit().putString(key, trimmed).commit()
            } catch (_: Throwable) {
                resetLocked()
                store()?.edit()?.putString(key, trimmed)?.commit()
            }
        }
    }

    private fun remove(key: String) {
        synchronized(lock) {
            try {
                prefs?.edit()?.remove(key)?.commit()
            } catch (_: Throwable) {
                resetLocked()
            }
        }
    }

    private fun store(): SharedPreferences? {
        prefs?.let { return it }
        return open().also { prefs = it }
    }

    private fun open(): SharedPreferences? {
        return try {
            createEncrypted()
        } catch (_: Throwable) {
            wipeFiles()
            try {
                createEncrypted()
            } catch (_: Throwable) {
                null
            }
        }
    }

    private fun createEncrypted(): SharedPreferences {
        val masterKey = MasterKey.Builder(app)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        return EncryptedSharedPreferences.create(
            app,
            FILE,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    private fun resetLocked() {
        prefs = null
        wipeFiles()
        prefs = open()
    }

    private fun wipeFiles() {
        runCatching { app.deleteSharedPreferences(FILE) }
        runCatching {
            File(app.applicationInfo.dataDir, "shared_prefs/$FILE.xml").delete()
        }
        runCatching {
            val keyStore = KeyStore.getInstance("AndroidKeyStore")
            keyStore.load(null)
            keyStore.deleteEntry(MasterKey.DEFAULT_MASTER_KEY_ALIAS)
        }
    }

    private companion object {
        const val FILE = "life_secure_prefs"
        const val KEY = "mobile_secret"
        const val SMS_KEY = "sms_secret"
    }
}
