package life.security.stage

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.NoCredentialException
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import life.securitylab.Vault
import org.json.JSONObject
import java.io.IOException

class MainActivity : ComponentActivity() {
    private lateinit var root: LinearLayout
    private lateinit var credentials: CredentialManager
    private lateinit var storage: life.security.AndroidRefreshStore
    private val api = StageApi()
    private var access: String? = null
    private var busy = false
    private var unlocked = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        credentials = CredentialManager.create(this)
        storage = RefreshStore(this)
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        }
        val scroll = ScrollView(this).apply { addView(root) }
        setContentView(scroll)
        val margin = (22 * resources.displayMetrics.density).toInt()
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { view, insets ->
            val system = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(system.left + margin, system.top + margin, system.right + margin, system.bottom + margin)
            insets
        }
        runTask({ locked(errorText(it)) }) { resumeSession() }
    }

    override fun onResume() {
        super.onResume()
        if (unlocked && !busy) runTask({ locked(errorText(it)) }) { resumeSession() }
    }

    private fun beginScreen(note: String) {
        root.removeAllViews()
        text("Life Security · Туршилт", 24f)
        text(note)
    }

    private fun text(message: String, size: Float = 17f) {
        root.addView(TextView(this).apply {
            text = message
            textSize = size
            setPadding(0, 8, 0, 12)
        })
    }

    private fun input(label: String, secret: Boolean = false) = EditText(this).also {
        it.hint = label
        it.setSingleLine()
        it.inputType = InputType.TYPE_CLASS_TEXT or if (secret) InputType.TYPE_TEXT_VARIATION_PASSWORD
            else InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        root.addView(it)
    }

    private fun button(label: String, action: () -> Unit) {
        root.addView(Button(this).apply { text = label; setOnClickListener { if (!busy) action() } })
    }

    private fun runTask(onError: (Exception) -> Unit, task: suspend () -> Unit) {
        if (busy) return
        busy = true
        lifecycleScope.launch {
            try {
                task()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                onError(error)
            } finally {
                busy = false
            }
        }
    }

    private suspend fun resumeSession() {
        try {
            val current = access
            if (current != null) {
                try {
                    confirm(current)
                    return
                } catch (error: StageFailure) {
                    if (error.status != 401) throw error
                }
            }
            val refresh = withContext(Dispatchers.IO) { storage.read() }
            if (refresh != null) {
                activate(api.request("session/refresh", JSONObject().put("refresh", refresh)))
                return
            }
        } catch (error: StageFailure) {
            if (error.status != 401) throw error
            withContext(Dispatchers.IO) { storage.clear() }
        }
        locked("Үргэлжлүүлэхийн тулд Google хаягаа баталгаажуулна уу.")
    }

    private fun locked(note: String) {
        unlocked = false
        access = null
        beginScreen(note)
        val pair = input("Холбох код (анхны бүртгэлд)")
        button("Google-ээр нэвтрэх") {
            val pairing = pair.text.toString().trim()
            pair.text.clear()
            runTask({ locked(errorText(it)) }) {
                beginScreen("Google баталгаажуулалтыг хүлээж байна.")
                verifyGoogle(pairing)
            }
        }
        button("Дахин шалгах") { runTask({ locked(errorText(it)) }) { resumeSession() } }
        button("Гарах") { finishAndRemoveTask() }
        button("Туршилтын аппыг устгах") {
            startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:$packageName")))
        }
    }

    private suspend fun verifyGoogle(pairing: String) {
        val status = api.request("status")
        requireStage(status)
        val body = JSONObject()
        if (pairing.isNotEmpty()) body.put("pairingCode", pairing)
        val pending = api.request("google/start", body)
        val nonce = pending.getString("nonce")
        val option = GetSignInWithGoogleOption.Builder(pending.getString("clientId")).setNonce(nonce).build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        val credential = credentials.getCredential(this, request).credential
        if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            throw SecurityException("Unexpected Google credential")
        }
        val idToken = GoogleIdTokenCredential.createFrom(credential.data).idToken
        val authorized = api.request("google/finish", JSONObject().put("nonce", nonce).put("idToken", idToken))
        passwordScreen(authorized.getString("grant"), status.getString("salt"))
    }

    private fun requireStage(status: JSONObject) {
        if (status.optString("environment") != "life-security-v2-fictional" ||
            status.optString("profile") != "life-pbkdf2-hkdf-v1" || !status.optBoolean("registered")
        ) throw StageFailure(503, "staging_not_registered")
    }

    private fun passwordScreen(grant: String, salt: String, message: String = "Google хаяг баталгаажлаа.") {
        beginScreen(message)
        val password = input("Туршилтын нууц үг", true)
        val secret = input("Туршилтын Secret Key", true)
        button("Нэвтрэх") {
            val entered = password.text.toString()
            val key = secret.text.toString()
            password.text.clear()
            secret.text.clear()
            runTask({ error ->
                if (error is StageFailure && error.status == 401) locked(errorText(error))
                else passwordScreen(grant, salt, errorText(error))
            }) {
                beginScreen("Нэвтэрч байна.")
                val authentication = withContext(Dispatchers.Default) {
                    val keys = Vault.derive(entered, key, Vault.decode(salt))
                    keys.unlock.fill(0)
                    keys.authentication
                }
                try {
                    val (wire, local) = NativePake.start(authentication).split('\n', limit = 2)
                    val pending = api.request("login/start", JSONObject().put("request", wire))
                    val proof = withContext(Dispatchers.Default) {
                        NativePake.finish(authentication, local, pending.getString("response"))
                    }
                    activate(api.request("login/finish", JSONObject()
                        .put("challenge", pending.getString("challenge")).put("proof", proof).put("grant", grant)))
                } finally {
                    authentication.fill(0)
                }
            }
        }
        button("Өөр Google хаяг сонгох") { locked("Өөр Google хаягаар үргэлжлүүлнэ үү.") }
    }

    private suspend fun activate(session: JSONObject) {
        val current = session.getString("access")
        withContext(Dispatchers.IO) { storage.write(session.getString("refresh")) }
        confirm(current)
    }

    private suspend fun confirm(current: String) {
        val me = api.request("me", access = current)
        if (me.optString("environment") != "life-security-v2-fictional" || me.optString("platform") != "android") {
            throw SecurityException("Unexpected staging server")
        }
        access = current
        unlocked = true
        beginScreen("Нэвтрэлт ба Google баталгаажуулалт амжилттай. Энэ орчин зөвхөн туршилтын өгөгдөлтэй.")
        button("Гарах") {
            runTask({ locked(errorText(it)) }) {
                val refresh = withContext(Dispatchers.IO) { storage.read() }
                val body = JSONObject()
                if (refresh != null) body.put("refresh", refresh)
                try {
                    api.request("session/logout", body, access)
                } finally {
                    withContext(Dispatchers.IO) { storage.clear() }
                }
                try { credentials.clearCredentialState(ClearCredentialStateRequest()) }
                catch (_: GetCredentialException) { }
                locked("Туршилтын эрхээс гарлаа.")
            }
        }
    }

    private fun errorText(error: Exception) = when (error) {
        is GetCredentialCancellationException -> "Google нэвтрэлтийг цуцаллаа."
        is NoCredentialException -> "Сонгох боломжтой Google хаяг олдсонгүй."
        is GetCredentialProviderConfigurationException -> "Google Play үйлчилгээ эсвэл OAuth тохиргоог шалгана уу."
        is GetCredentialException -> "Google баталгаажуулалт амжилтгүй. Өөр хаяг сонгож эсвэл дахин оролдоно уу."
        is IOException -> "Туршилтын сервертэй холбогдсонгүй. USB холболтыг шалгана уу."
        is StageFailure -> when (error.code) {
            "google_account_not_enrolled" -> "Энэ Google хаягт туршилтын эрх олгоогүй."
            "google_identity_mismatch" -> "Сонгосон Google хаяг холбох кодтой таарахгүй байна."
            "google_not_configured" -> "Туршилтын Google OAuth тохиргоо бэлэн болоогүй байна."
            "staging_not_registered" -> "Компьютер дээр туршилтын бүртгэлээ эхлүүлнэ үү."
            "authentication_failed" -> "Баталгаажуулалтын хугацаа дууссан эсвэл эрх цуцлагдсан."
            else -> "Туршилтын баталгаажуулалтыг дахин оролдоно уу."
        }
        else -> "Туршилтын нэвтрэлт амжилтгүй. Оруулсан утгаа шалгана уу."
    }
}
