package life.android.security

import android.app.Activity
import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import life.android.BuildConfig
import life.android.data.LifeJson
import life.security.AndroidRefreshStore
import life.securitylab.Vault
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.time.Instant
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException

internal object NativePake {
    init { System.loadLibrary("life_security_pake") }
    @JvmStatic external fun start(authentication: ByteArray): String
    @JvmStatic external fun finish(authentication: ByteArray, state: String, response: String): String
}

internal class AuthorityFailure(val status: Int, val code: String, private val path: String? = null) : Exception(code) {
    // Only these two requests present the stored refresh grant during automatic recovery.
    val rejectsRenewal get() = status == 401 && code == "authentication_failed" &&
        (path == "session/refresh" || path == "device/trust")
    val requiresGoogle get() = status == 403 && code == "google_reverification_required" && path == "session/refresh"
}
internal class AuthorityNetworkFailure(cause: IOException) : Exception(cause)

internal fun Exception.isIssuerOutage(): Boolean = when (this) {
    is AuthorityFailure -> status in 500..599 || status == 429
    is AuthorityNetworkFailure -> true
    else -> false
}

private class AndroidAuthority {
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).callTimeout(12, TimeUnit.SECONDS).build()

    suspend fun request(path: String, body: JSONObject? = null, access: String? = null): JSONObject =
        withContext(Dispatchers.IO) {
            val request = Request.Builder()
                .url(BuildConfig.SECURITY_V2_ISSUER + "/api/android/" + path)
                .header("Cache-Control", "no-store")
                .apply {
                    if (access != null) header("Authorization", "Bearer $access")
                    if (body != null) post(body.toString().toRequestBody("application/json".toMediaType()))
                }.build()
            try {
                client.newCall(request).execute().use { response ->
                    if (response.code in 500..599) throw AuthorityFailure(response.code, "authority_unavailable")
                    val invalid = AuthorityFailure(response.code, "invalid_response")
                    val source = response.body?.source() ?: throw invalid
                    val result = try {
                        if (source.request(8193L)) throw invalid
                        JSONObject(source.readUtf8())
                    } catch (_: JSONException) {
                        throw invalid
                    } catch (error: IOException) {
                        if (response.code == 401 || response.code == 403) throw invalid
                        throw error
                    }
                    if (!response.isSuccessful) throw AuthorityFailure(response.code, result.optString("error"), path)
                    result
                }
            } catch (error: IOException) {
                if (error is SSLException) throw error
                throw AuthorityNetworkFailure(error)
            }
        }
}

internal sealed interface SecurityState {
    data object Checking : SecurityState
    data class Locked(val message: String, val googleAccountDenied: Boolean = false) : SecurityState
    data class Unavailable(val message: String) : SecurityState
    data object GoogleVerified : SecurityState
    data class Active(val expiresAt: Long) : SecurityState
}

@Serializable
internal data class VerifiedDevice(val id: String, val access: String, val expiresAt: Long)

@Serializable
private data class SavedAccess(val boot: Int, val device: VerifiedDevice)

internal class SecuritySession(
    private val context: Context,
    private val changed: (VerifiedDevice?) -> Unit,
    private val endEnrollment: () -> Unit,
    scope: CoroutineScope,
) {
    private val namespace by lazy {
        val scope = BuildConfig.SECURITY_V2_ISSUER.toHttpUrl().host + "-" + BuildConfig.SECURITY_V2_ISSUER.toHttpUrl().port
        "${context.packageName}.v2.$scope"
    }
    private val storage by lazy { AndroidRefreshStore(context.applicationContext, namespace) }
    private val deviceKey by lazy { TrustedDeviceKey("$namespace/device/v1") }
    private val google by lazy { CredentialManager.create(context.applicationContext) }
    private val api = AndroidAuthority()
    private val accessFiles by lazy { DeviceFiles(context, "session-access") }
    private val accessFile = File(context.noBackupFilesDir, "session-access")
    private val vaultFile = File(context.noBackupFilesDir, "trusted-vault-v1")
    private val protectedVault by lazy { DeviceFiles(context, "trusted-vault") }
    private val resuming = MutableStateFlow(BuildConfig.SECURITY_V2_ENCRYPTED_ONLY && vaultFile.exists())
    val resumingVault = resuming.asStateFlow()
    @Volatile private var manualLock = false
    private val bootCount get() = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)
    private val operations = Mutex()
    private var restored = false
    private var lastConfirmed = 0L
    var issuerAvailable = true
        private set
    private val mutable = MutableStateFlow<SecurityState>(SecurityState.Checking)
    val state = mutable.asStateFlow()
    private var current: VerifiedDevice? = null
    private var ownerProof: String? = null
    private var accountSalt: String? = null
    private var renewGoogle = false
    private val vault = VaultAccess(scope, SystemClock::elapsedRealtime)
    val vaultUnlocked = vault.isUnlocked
    val dashboard = vault.dashboard
    private val projection by lazy { PrivateSnapshot(context) }
    private val loading = MutableStateFlow(false)
    val loadingDashboard = loading.asStateFlow()

    fun lockVault() = vault.lock()
    val remembered get() = vault.remembered
    val canResumeVault get() = BuildConfig.SECURITY_V2_ENCRYPTED_ONLY && !manualLock && vaultFile.exists()
    fun pauseVault() = vault.pause()

    fun forgetVault() {
        manualLock = true
        vault.lock()
        resuming.value = false
        if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) protectedVault.delete(vaultFile)
    }

    private suspend fun openWorkspace(active: VerifiedDevice, input: VaultInput?, attempt: Long): String? {
        check(active.expiresAt > SystemClock.elapsedRealtime())
        val response = api.request("vault", access = active.access)
        val data = LifeJson.decodeFromString(VaultResponse.serializer(), response.toString())
        val wrapped = data.vault ?: return "Эхлээд Life Issuer порталд түлхүүрийн сан үүсгэнэ үү."
        withContext(Dispatchers.IO) {
            val publicKey = if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY && input !is VaultInput.Recovery &&
                !storage.exists()) deviceKey.publicKey() else null
            if (publicKey == null) {
                if (input != null) vault.finish(attempt, active.expiresAt, wrapped.unwrap(input, data.salt), wrapped.accountId)
            } else {
                val binding = wrapped.deviceBinding(BuildConfig.SECURITY_V2_ISSUER, BuildConfig.SECURITY_V2_HUB,
                    active.id, publicKey, data.salt)
                // The opener captures only public binding information. No password,
                // Secret Key, recovery material or clear vault key survives this call.
                val reader = deviceReader(binding)
                val candidate = input?.let { wrapped.unwrap(it, data.salt) } ?: reader()
                vault.finish(attempt, active.expiresAt, candidate, wrapped.accountId) { key ->
                    if (input != null) {
                        protectedVault.writeBytes(vaultFile, key, binding)
                        manualLock = false
                    } else check(!manualLock)
                    reader
                }
            }
        }
        return null
    }

    private fun deviceReader(binding: ByteArray): () -> ByteArray = {
        checkNotNull(protectedVault.readBytes(vaultFile, binding))
    }

    // Called with operations held. Revalidate the current issuer envelope on
    // process start and after renewal, including when WorkManager starts Life.
    private suspend fun resumeVault(active: VerifiedDevice, input: VaultInput.Credential? = null) {
        if (!BuildConfig.SECURITY_V2_ENCRYPTED_ONLY || vaultUnlocked.value) return
        if (input == null && (manualLock || !vaultFile.exists())) { resuming.value = false; return }
        val attempt = vault.begin()
        resuming.value = true
        try {
            openWorkspace(active, input, attempt)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // An outage must not discard a remembered device or its session.
            vault.lockIfCurrent(attempt)
        } finally { resuming.value = false }
    }

    fun protectSms(operation: String, bytes: ByteArray, saved: ShadowDocument?): ShadowDocument {
        try {
            check(BuildConfig.SECURITY_V2_VAULT_ENABLED)
            return vault.protectSms(operation, bytes, saved)
        } finally { bytes.fill(0) }
    }

    suspend fun verifyShadow(refreshOnly: Boolean = false): String = operations.withLock {
        val ticket = vault.capture().second
        val encrypted = BuildConfig.SECURITY_V2_ENCRYPTED_ONLY
        if (encrypted) loading.value = true
        try {
            val active = checkNotNull(current)
            check(BuildConfig.SECURITY_V2_VAULT_ENABLED && mutable.value is SecurityState.Active &&
                active.expiresAt > SystemClock.elapsedRealtime())
            val revision = withContext(Dispatchers.IO) {
                ShadowSync(context, vault, active.access).run(refreshOnly, if (encrypted) projection else null)
            }
            "Шифрлэсэн хуулбарыг тайлж шалгалаа. Хувилбар $revision."
        } catch (error: Exception) {
            if (encrypted) vault.loadFailed(ticket, "Бүртгэлийг ачаалж чадсангүй. Холболтоо шалгаад дахин оролдоно уу.")
            throw error
        } finally { loading.value = false }
    }

    suspend fun unlockVault(input: VaultInput): String? {
        check(BuildConfig.SECURITY_V2_VAULT_ENABLED)
        if (input is VaultInput.Recovery) forgetVault()
        val attempt = vault.begin()
        var access: String? = null
        return try {
            operations.withLock {
                val active = checkNotNull(current)
                check(mutable.value is SecurityState.Active && active.expiresAt > SystemClock.elapsedRealtime())
                access = active.access
                openWorkspace(active, input, attempt)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: AuthorityFailure) {
            if (error.status == 401) access?.let { resume(rejectedAccess = it) }
            if (error.status == 404) "Энэ сервер түлхүүрийн сан дэмжихгүй байна." else message(error)
        } catch (error: Exception) {
            if (error.isIssuerOutage() || error is SSLException) message(error)
            else "Сан нээгдсэнгүй. Нэвтрэх мэдээлэл эсвэл сэргээх түлхүүрээ шалгана уу."
        }
    }

    private fun clearActiveSession() {
        resuming.value = false
        lockVault()
        current = null
        ownerProof = null
        accountSalt = null
        changed(null)
    }

    private fun lock(message: String, googleAccountDenied: Boolean = false) {
        clearActiveSession()
        mutable.value = SecurityState.Locked(message, googleAccountDenied)
    }

    private fun publish(device: VerifiedDevice) {
        if (current?.access != device.access || current?.id != device.id) {
            resuming.value = BuildConfig.SECURITY_V2_ENCRYPTED_ONLY && !manualLock && vaultFile.exists()
            lockVault()
        }
        renewGoogle = false
        current = device
        changed(device)
        mutable.value = SecurityState.Active(device.expiresAt)
    }

    fun hasRefresh(): Boolean = storage.exists() || runCatching { deviceKey.exists() }.getOrDefault(true)

    suspend fun restore() = operations.withLock { restoreAccess() }

    private suspend fun restoreAccess() {
        if (restored) return
        val saved = withContext(Dispatchers.IO) {
            runCatching {
                accessFiles.read(accessFile)?.let { LifeJson.decodeFromString(SavedAccess.serializer(), it) }
            }.getOrNull()
        }
        restored = true
        val boot = bootCount
        if (boot >= 0 && saved?.boot == boot && saved.device.expiresAt > SystemClock.elapsedRealtime()) {
            publish(saved.device)
        }
    }

    private suspend fun forgetAccess() {
        withContext(Dispatchers.IO) { accessFiles.delete(accessFile) }
        clearActiveSession()
    }

    suspend fun resume(rejectedAccess: String? = null) = operations.withLock {
        restoreAccess()
        // A delayed response must not invalidate a replacement grant.
        if (rejectedAccess != null && current?.access != rejectedAccess) return@withLock
        val state = mutable.value
        if (state is SecurityState.GoogleVerified || (state is SecurityState.Locked && state.googleAccountDenied)) {
            return@withLock
        }
        try {
            val now = SystemClock.elapsedRealtime()
            var active = current
            if (rejectedAccess != null) {
                forgetAccess()
                mutable.value = SecurityState.Unavailable("Нэвтрэх эрхийг шинэчилж байна.")
                active = null
            }
            if (active != null && active.expiresAt - now > RENEW_BEFORE) {
                if (!issuerAvailable || lastConfirmed == 0L || now - lastConfirmed > 30_000L) {
                    try {
                        confirm(active.access)
                        return@withLock
                    } catch (error: AuthorityFailure) {
                        if (error.status != 401 || error.code != "authentication_failed") throw error
                        forgetAccess()
                        mutable.value = SecurityState.Unavailable("Нэвтрэх эрхийг шинэчилж байна.")
                    }
                } else {
                    resumeVault(active)
                    return@withLock
                }
            }
            withContext(NonCancellable) {
                if (restoreTrust()) return@withContext
                val (refresh, hadKey) = withContext(Dispatchers.IO) { storage.read() to deviceKey.exists() }
                if (refresh != null) {
                    // Persist legacy rotations even if the Activity or worker loses its scope.
                    activate(api.request("session/refresh", JSONObject().put("refresh", refresh)))
                } else {
                    forgetAccess()
                    forgetVault()
                    withContext(Dispatchers.IO) { deviceKey.clear() }
                    lock(if (hadKey) message(AuthorityFailure(401, "authentication_failed"))
                        else "Үргэлжлүүлэхийн тулд Google хаягаа баталгаажуулна уу.")
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            renewGoogle = error is AuthorityFailure && error.requiresGoogle
            val rejected = error is AuthorityFailure && error.rejectsRenewal
            if (rejected || renewGoogle) {
                forgetAccess()
                if (rejected) forgetVault()
                if (rejected) withContext(Dispatchers.IO) {
                    storage.clear()
                    deviceKey.clear()
                }
                lock(message(error))
            } else {
                resuming.value = false
                issuerAvailable = false
                if (current?.let { it.expiresAt > SystemClock.elapsedRealtime() } == true) return@withLock
                clearActiveSession()
                mutable.value = SecurityState.Unavailable(
                    if (error.isIssuerOutage() || error is SSLException) message(error)
                    else "Нэвтрэх эрхийг шалгаж чадсангүй. Дахин оролдоно уу.",
                )
            }
        }
    }

    suspend fun expire(access: String) = operations.withLock {
        if (current?.let { it.access == access && it.expiresAt <= SystemClock.elapsedRealtime() } == true) {
            clearActiveSession()
            mutable.value = SecurityState.Unavailable("Нэвтрэх эрхийг шинэчилж байна.")
        }
    }

    suspend fun verifyGoogle(activity: Activity, pairingCode: String) = operations.withLock {
        mutable.value = SecurityState.Checking
        try {
            val status = api.request("status")
            if (status.optString("environment") != "life-security-v2-production" ||
                status.optString("profile") != "life-pbkdf2-hkdf-v1" ||
                status.optString("googleClientId") != BuildConfig.SECURITY_V2_GOOGLE_ID ||
                !status.optBoolean("registered")
            ) throw AuthorityFailure(503, "authority_unavailable")
            val body = JSONObject()
            if (pairingCode.isNotBlank()) body.put("pairingCode", pairingCode)
            val pending = api.request("google/start", body)
            val nonce = pending.getString("nonce")
            if (pending.optString("clientId") != BuildConfig.SECURITY_V2_GOOGLE_ID) throw SecurityException()
            val option = GetSignInWithGoogleOption.Builder(BuildConfig.SECURITY_V2_GOOGLE_ID).setNonce(nonce).build()
            val credential = google.getCredential(activity, GetCredentialRequest.Builder().addCredentialOption(option).build()).credential
            if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                throw SecurityException()
            }
            val token = GoogleIdTokenCredential.createFrom(credential.data).idToken
            val proof = api.request("google/finish", JSONObject().put("nonce", nonce).put("idToken", token))
            if (renewGoogle) {
                val refresh = withContext(Dispatchers.IO) { storage.read() }
                    ?: throw AuthorityFailure(401, "authentication_failed")
                withContext(NonCancellable) {
                    activate(api.request("google/renew", JSONObject().put("refresh", refresh).put("grant", proof.getString("grant"))))
                }
                return@withLock
            }
            accountSalt = status.getString("salt")
            ownerProof = proof.getString("grant")
            mutable.value = SecurityState.GoogleVerified
        } catch (cancelled: CancellationException) {
            lock("Google баталгаажуулалтыг дахин эхлүүлнэ үү.")
            throw cancelled
        } catch (error: Exception) {
            lock(message(error), googleAccountDenied = error is AuthorityFailure && error.code == "google_account_not_enrolled")
        }
    }

    suspend fun signIn(password: String, secretKey: String, deviceCode: String) = operations.withLock {
        val proof = ownerProof ?: return@withLock
        val salt = accountSalt ?: return@withLock
        mutable.value = SecurityState.Checking
        try {
            val authentication = withContext(Dispatchers.Default) {
                Vault.derive(password, secretKey, Vault.decode(salt)).run {
                    unlock.fill(0)
                    authentication
                }
            }
            try {
                val (wire, local) = withContext(Dispatchers.Default) { NativePake.start(authentication).split('\n', limit = 2) }
                val pending = api.request("login/start", JSONObject().put("request", wire))
                val response = withContext(Dispatchers.Default) { NativePake.finish(authentication, local, pending.getString("response")) }
                withContext(NonCancellable) {
                    val session = api.request("login/finish", JSONObject()
                        .put("challenge", pending.getString("challenge")).put("proof", response)
                        .put("grant", proof).put("deviceGrant", deviceCode))
                    val refresh = session.getString("refresh")
                    forgetVault()
                    withContext(Dispatchers.IO) { storage.write(refresh) }
                    if (!restoreTrust()) confirm(session.getString("access"))
                    resumeVault(checkNotNull(current), VaultInput.Credential(password, secretKey))
                    ownerProof = null
                    accountSalt = null
                }
            } finally {
                authentication.fill(0)
            }
        } catch (cancelled: CancellationException) {
            if (mutable.value !is SecurityState.Active) lock("Нэвтрэлтийг дахин эхлүүлнэ үү.")
            throw cancelled
        } catch (error: Exception) {
            if (hasRefresh()) mutable.value = SecurityState.Unavailable("Нэвтрэх эрхийг шалгаж чадсангүй. Дахин оролдоно уу.")
            else lock(message(error))
        }
    }

    suspend fun chooseAnother() = operations.withLock {
        try {
            google.clearCredentialState(ClearCredentialStateRequest())
        } catch (_: GetCredentialException) {
            // The explicit account chooser remains available.
        }
        lock("Өөр Google хаягаар үргэлжлүүлнэ үү.")
    }

    suspend fun signOut() = operations.withLock {
        forgetVault()
        withContext(NonCancellable) {
            val access = current?.access
            val refresh = withContext(Dispatchers.IO) { runCatching { storage.read() }.getOrNull() }
            endEnrollment()
            forgetAccess()
            val result = runCatching {
                val key = withContext(Dispatchers.IO) { deviceKey.publicKey() }
                if (key == null || proveDevice(key, "forget", allowOldIssuer = refresh != null) == null) {
                    val body = JSONObject()
                    if (refresh != null) body.put("refresh", refresh)
                    api.request("session/logout", body, access)
                }
            }
            withContext(Dispatchers.IO) {
                storage.clear()
                deviceKey.clear()
            }
            renewGoogle = false
            lock("Бүртгэлээс гарлаа.")
            if (result.isFailure) {
                lock("Энэ төхөөрөмжөөс гарлаа. Серверийн төхөөрөмжийн эрхийг бүртгэлийн порталаас цуцална уу.")
            }
        }
    }

    private suspend fun restoreTrust(): Boolean {
        val existing = withContext(Dispatchers.IO) { deviceKey.publicKey() }
        if (existing != null) {
            val active = try {
                proveDevice(existing, "resume", allowOldIssuer = false)
            } catch (error: AuthorityFailure) {
                if (error.status == 404 && error.code == "not_found" && storage.exists()) return false
                throw error
            }
            if (active != null) {
                acceptTrusted(active)
                return true
            }
        }
        val refresh = withContext(Dispatchers.IO) { storage.read() } ?: return false
        val key = existing ?: checkNotNull(withContext(Dispatchers.IO) { deviceKey.publicKey(create = true) })
        try {
            val signature = withContext(Dispatchers.IO) { deviceKey.sign("trust", refresh) }
            api.request("device/trust", JSONObject().put("refresh", refresh).put("publicKey", key).put("signature", signature))
        } catch (error: AuthorityFailure) {
            if (error.status == 404 && error.code == "not_found") return false
            throw error
        }
        acceptTrusted(checkNotNull(proveDevice(key, "resume", allowOldIssuer = false)))
        return true
    }

    private suspend fun acceptTrusted(active: JSONObject) {
        withContext(Dispatchers.IO) { storage.clear() }
        confirm(active.getString("access"))
    }

    private suspend fun proveDevice(key: String, action: String, allowOldIssuer: Boolean): JSONObject? {
        val pending = try {
            api.request("device/$action/start", JSONObject().put("publicKey", key))
        } catch (error: AuthorityFailure) {
            if (error.status == 404 && (error.code == "device_not_trusted" || allowOldIssuer && error.code == "not_found")) return null
            throw error
        }
        val challenge = pending.getString("challenge")
        check(challenge.matches(Regex("[A-Za-z0-9_-]{43}")))
        val signature = withContext(Dispatchers.IO) { deviceKey.sign(action, challenge) }
        return try {
            api.request("device/$action/finish", JSONObject().put("challenge", challenge).put("signature", signature))
        } catch (error: AuthorityFailure) {
            if (error.status == 404 && error.code == "device_not_trusted") return null
            throw error
        }
    }

    private suspend fun activate(session: JSONObject) {
        val access = session.getString("access")
        val refresh = session.getString("refresh")
        // Commit rotation before any dependent requests can unlock the app.
        withContext(Dispatchers.IO) { storage.write(refresh) }
        confirm(access)
    }

    private suspend fun confirm(access: String) {
        val requestedAt = SystemClock.elapsedRealtime()
        val self = api.request("me", access = access)
        if (self.optString("environment") != "life-security-v2-production" || self.optString("platform") != "android") {
            throw SecurityException()
        }
        val expires = Instant.parse(self.getString("expiresAt")).toEpochMilli()
        val serverTime = Instant.parse(self.getString("serverTime")).toEpochMilli()
        val verified = VerifiedDevice(self.getString("device"), access, requestedAt + (expires - serverTime).coerceIn(0, 900_000))
        check(verified.expiresAt > SystemClock.elapsedRealtime())
        val boot = bootCount
        if (boot >= 0) {
            withContext(Dispatchers.IO) {
                accessFiles.write(accessFile, LifeJson.encodeToString(SavedAccess.serializer(), SavedAccess(boot, verified)))
            }
        }
        issuerAvailable = true
        lastConfirmed = requestedAt
        publish(verified)
        resumeVault(verified)
    }

    internal companion object {
        const val RENEW_BEFORE = 120_000L

        fun renewalDelay(expiresAt: Long, now: Long): Long {
            val remaining = expiresAt - now
            // An issuer cap can leave a freshly rotated access grant shorter than
            // the normal renewal lead time. Wait for that cap instead of rotating in a loop.
            return if (remaining > RENEW_BEFORE) remaining - RENEW_BEFORE else remaining.coerceAtLeast(0)
        }
    }

    private fun message(error: Exception) = when (error) {
        is GetCredentialCancellationException -> "Google нэвтрэлтийг цуцаллаа."
        is NoCredentialException -> "Сонгох боломжтой Google хаяг олдсонгүй."
        is GetCredentialProviderConfigurationException -> "Google Play үйлчилгээ эсвэл OAuth тохиргоог шалгана уу."
        is GetCredentialException -> "Google баталгаажуулалтыг дахин оролдох эсвэл өөр хаяг сонгоно уу."
        is SSLException -> "Баталгаажуулах серверийн аюулгүй холболтыг шалгаж чадсангүй."
        is AuthorityNetworkFailure -> "Сүлжээнд холбогдсонгүй. Өгөгдөл хадгалагдсан хэвээр байна."
        is AuthorityFailure -> when (error.code) {
            "google_account_not_enrolled" -> "Энэ Google хаягт Life ашиглах эрх олгоогүй."
            "google_identity_mismatch" -> "Сонгосон Google хаяг холбох кодтой таарахгүй байна."
            "google_unavailable", "authority_unavailable" -> "Баталгаажуулах үйлчилгээ түр ажиллахгүй байна."
            "google_reverification_required" -> "Google хаягийн баталгаажуулалтыг шинэчилнэ үү."
            "authentication_failed" -> "Нэвтрэх эрх цуцлагдсан эсвэл хугацаа дууссан. Дахин баталгаажуулна уу."
            "try_again_later" -> "Хэт олон оролдлого хийлээ. Түр хүлээгээд дахин оролдоно уу."
            else -> "Баталгаажуулах боломжгүй байна."
        }
        else -> "Нууц үг, Secret Key болон зөвшөөрөх кодоо шалгана уу."
    }
}
