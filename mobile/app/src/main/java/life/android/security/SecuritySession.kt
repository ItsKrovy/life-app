package life.android.security

import android.app.Activity
import android.content.Context
import android.os.SystemClock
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import life.android.BuildConfig
import life.security.AndroidRefreshStore
import life.securitylab.Vault
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.time.Instant
import java.util.concurrent.TimeUnit

internal object NativePake {
    init { System.loadLibrary("life_security_pake") }
    @JvmStatic external fun start(authentication: ByteArray): String
    @JvmStatic external fun finish(authentication: ByteArray, state: String, response: String): String
}

internal class AuthorityFailure(val status: Int, val code: String) : Exception(code)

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
            client.newCall(request).execute().use { response ->
                val source = response.body?.source() ?: throw AuthorityFailure(response.code, "invalid_response")
                if (source.request(8193L)) throw AuthorityFailure(response.code, "invalid_response")
                val result = JSONObject(source.readUtf8())
                if (!response.isSuccessful) throw AuthorityFailure(response.code, result.optString("error"))
                result
            }
        }
}

internal sealed interface SecurityState {
    data object Checking : SecurityState
    data class Locked(val message: String, val googleAccountDenied: Boolean = false) : SecurityState
    data object GoogleVerified : SecurityState
    data class Active(val expiresAt: Long) : SecurityState
}

internal data class VerifiedDevice(val id: String, val access: String, val expiresAt: Long)

internal class SecuritySession(
    context: Context,
    private val changed: (VerifiedDevice?) -> Unit,
) {
    private val storage by lazy {
        val scope = BuildConfig.SECURITY_V2_ISSUER.toHttpUrl().host + "-" + BuildConfig.SECURITY_V2_ISSUER.toHttpUrl().port
        AndroidRefreshStore(context.applicationContext, "${context.packageName}.v2.$scope")
    }
    private val google by lazy { CredentialManager.create(context.applicationContext) }
    private val api = AndroidAuthority()
    private val operations = Mutex()
    private val mutable = MutableStateFlow<SecurityState>(SecurityState.Checking)
    val state = mutable.asStateFlow()
    private var current: VerifiedDevice? = null
    private var ownerProof: String? = null
    private var accountSalt: String? = null
    private var renewGoogle = false

    private fun lock(message: String, googleAccountDenied: Boolean = false) {
        current = null
        ownerProof = null
        accountSalt = null
        changed(null)
        mutable.value = SecurityState.Locked(message, googleAccountDenied)
    }

    suspend fun resume() = operations.withLock {
        val state = mutable.value
        if (state is SecurityState.GoogleVerified || (state is SecurityState.Locked && state.googleAccountDenied)) {
            return@withLock
        }
        try {
            val access = current?.access
            if (access != null) {
                try {
                    confirm(access)
                    return@withLock
                } catch (error: AuthorityFailure) {
                    if (error.status != 401) throw error
                }
            }
            val refresh = withContext(Dispatchers.IO) { storage.read() }
            if (refresh == null) {
                lock("Үргэлжлүүлэхийн тулд Google хаягаа баталгаажуулна уу.")
                return@withLock
            }
            activate(api.request("session/refresh", JSONObject().put("refresh", refresh)))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            renewGoogle = error is AuthorityFailure && error.code == "google_reverification_required"
            if (error is AuthorityFailure && error.status == 401) withContext(Dispatchers.IO) { storage.clear() }
            lock(message(error))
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
                activate(api.request("google/renew", JSONObject().put("refresh", refresh).put("grant", proof.getString("grant"))))
                renewGoogle = false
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
                activate(api.request("login/finish", JSONObject()
                    .put("challenge", pending.getString("challenge")).put("proof", response)
                    .put("grant", proof).put("deviceGrant", deviceCode)))
                ownerProof = null
                accountSalt = null
            } finally {
                authentication.fill(0)
            }
        } catch (cancelled: CancellationException) {
            lock("Нэвтрэлтийг дахин эхлүүлнэ үү.")
            throw cancelled
        } catch (error: Exception) {
            lock(message(error))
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
        val access = current?.access
        try {
            val refresh = withContext(Dispatchers.IO) { storage.read() }
            val body = JSONObject()
            if (refresh != null) body.put("refresh", refresh)
            api.request("session/logout", body, access)
            withContext(Dispatchers.IO) { storage.clear() }
            renewGoogle = false
            lock("Бүртгэлээс гарлаа.")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            lock("Сервер дээрх сессийг хааж чадсангүй. Интернэтэд холбогдоод дахин гарна уу.")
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
        val self = api.request("me", access = access)
        if (self.optString("environment") != "life-security-v2-production" || self.optString("platform") != "android") {
            throw SecurityException()
        }
        val expires = Instant.parse(self.getString("expiresAt")).toEpochMilli()
        val serverTime = Instant.parse(self.getString("serverTime")).toEpochMilli()
        val verified = VerifiedDevice(self.getString("device"), access,
            SystemClock.elapsedRealtime() + (expires - serverTime).coerceIn(0, 900_000))
        current = verified
        changed(verified)
        mutable.value = SecurityState.Active(verified.expiresAt)
    }

    private fun message(error: Exception) = when (error) {
        is GetCredentialCancellationException -> "Google нэвтрэлтийг цуцаллаа."
        is NoCredentialException -> "Сонгох боломжтой Google хаяг олдсонгүй."
        is GetCredentialProviderConfigurationException -> "Google Play үйлчилгээ эсвэл OAuth тохиргоог шалгана уу."
        is GetCredentialException -> "Google баталгаажуулалтыг дахин оролдох эсвэл өөр хаяг сонгоно уу."
        is IOException -> "Сүлжээнд холбогдсонгүй. Өгөгдөл хадгалагдсан хэвээр байна."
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
