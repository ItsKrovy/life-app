package life.android.data

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.io.File
import java.security.KeyStore
import java.util.UUID
import android.os.SystemClock
import life.android.BuildConfig
import life.android.security.VerifiedDevice

internal class MobileCredential(val sessionId: String, val secret: String)

/**
 * Encrypted MOBILE_SECRET. Creation, read, and write must never crash the process:
 * a corrupt Tink keyset after the first save is a common crash-loop on EncryptedSharedPreferences.
 */
class SecretStore(context: Context) {
    private val app = context.applicationContext
    private val lock = Any()
    private var prefs: SharedPreferences? = null
    @Volatile private var verifiedDevice: VerifiedDevice? = null

    internal fun verifiedDevice(value: VerifiedDevice?): VerifiedDevice? = synchronized(lock) {
        val previous = verifiedDevice
        verifiedDevice = value
        previous
    }

    private fun activeDevice() = verifiedDevice?.takeIf { it.expiresAt > SystemClock.elapsedRealtime() }

    fun hasSecret(): Boolean = !get().isNullOrBlank()

    fun get(): String? = if (BuildConfig.SECURITY_V2) activeDevice()?.access else read(KEY)

    fun save(secret: String) {
        check(!BuildConfig.SECURITY_V2)
        val trimmed = secret.trim()
        if (trimmed.isEmpty()) return
        synchronized(lock) {
            val store = store() ?: return
            try {
                if (store.getString(KEY, null) == trimmed) return
                check(store.edit().putString(KEY, trimmed)
                    .putString(SESSION, UUID.randomUUID().toString()).remove(QUICK_COMMAND).commit())
            } catch (_: Exception) {
                resetLocked()
                store()?.edit()?.putString(KEY, trimmed)
                    ?.putString(SESSION, UUID.randomUUID().toString())?.commit()
            }
        }
    }

    fun clear() {
        synchronized(lock) {
            try {
                store()?.let { check(it.edit().remove(KEY).remove(SESSION).remove(QUICK_COMMAND).commit()) }
            } catch (_: Exception) {
                resetLocked()
            }
        }
    }

    internal fun mobileCredential(): MobileCredential? = synchronized(lock) {
        if (BuildConfig.SECURITY_V2) return activeDevice()?.let { MobileCredential(it.id, it.access) }
        val secret = read(KEY) ?: return null
        var session = read(SESSION)
        if (session == null) {
            session = UUID.randomUUID().toString()
            if (store()?.edit()?.putString(SESSION, session)?.commit() != true) return null
        }
        MobileCredential(session, secret)
    }

    internal fun readQuickCommands(sessionId: String): String? = synchronized(lock) {
        if (BuildConfig.SECURITY_V2) {
            return if (activeDevice()?.id == sessionId && read(V2_QUICK_SESSION) == sessionId) read(V2_QUICK_COMMAND) else null
        }
        if (read(SESSION) == sessionId) read(QUICK_COMMAND) else null
    }

    internal fun saveQuickCommands(sessionId: String, value: String): Boolean = synchronized(lock) {
        if (BuildConfig.SECURITY_V2) {
            if (activeDevice()?.id != sessionId) return false
            return runCatching { store()?.edit()?.putString(V2_QUICK_SESSION, sessionId)
                ?.putString(V2_QUICK_COMMAND, value)?.commit() == true }.getOrDefault(false)
        }
        if (read(SESSION) != sessionId) return false
        runCatching { store()?.edit()?.putString(QUICK_COMMAND, value)?.commit() == true }.getOrDefault(false)
    }

    internal fun invalidateQuickCommands(sessionId: String) = synchronized(lock) {
        if (read(SESSION) != sessionId) return@synchronized
        try {
            check(store()?.edit()?.putString(SESSION, UUID.randomUUID().toString())
                ?.remove(QUICK_COMMAND)?.commit() == true)
        } catch (_: Exception) {
            resetLocked()
        }
    }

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
        const val SESSION = "mobile_credential_session"
        const val QUICK_COMMAND = "quick_command_outbox_v1"
        const val V2_QUICK_COMMAND = "security_v2_quick_command_outbox"
        const val V2_QUICK_SESSION = "security_v2_quick_command_device"
    }
}
