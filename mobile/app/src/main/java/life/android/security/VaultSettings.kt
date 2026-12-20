package life.android.security

import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.TextObfuscationMode
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.maxLengthReject
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedSecureTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import life.android.ui.components.Eyebrow
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted

@Composable
internal fun VaultSettings(session: SecuritySession, prefs: life.android.data.PrefsStore) {
    val opened by session.vaultUnlocked.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var recovery by remember { mutableStateOf(false) }
    // Keep secrets out of saved instance state and prevent copying them back out.
    val password = remember { TextFieldState() }
    val key = remember { TextFieldState() }
    var notice by remember { mutableStateOf<String?>(null) }
    var work by remember { mutableStateOf<Job?>(null) }
    fun clear() {
        password.clearText()
        key.clearText()
        notice = null
    }
    LifecycleResumeEffect(session) {
        onPauseOrDispose {
            work?.cancel()
            if (!life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) session.lockVault()
            clear()
        }
    }
    LifeCard {
        val encrypted = life.android.BuildConfig.SECURITY_V2_ENCRYPTED_ONLY
        Eyebrow(if (encrypted) "Шифрлэсэн мэдээлэл" else "Түлхүүрийн сан · Тусгаарласан туршилт")
        if (opened) {
            Muted(if (encrypted && session.remembered) "Энэ төхөөрөмж дээр Life автоматаар нээгдэнэ. «Түгжих» товчийг дарвал дараагийн удаа нууц үг, Secret Key шаардана."
                else "Сан нээлттэй. Аппаас гарах эсвэл 5 минут өнгөрөхөд сан автоматаар түгжигдэнэ.")
            var bankProtected by remember { mutableStateOf(prefs.protectBankSms) }
            if (bankProtected) Muted("Сан түгжээтэй үед банкны SMS утсан дээр хүлээнэ. Web дээр сангаа нээж, гүйлгээг шалгаад хадгалахад үлдэгдэл шинэчлэгдэнэ.")
            if (!encrypted && bankProtected) Muted("Энгийн горимд шилжвэл сервер банкны SMS-г унших боломжтой. Үлдэгдэл шинэчлэхэд өмнөх SMS-г дахин уншиж болно.")
            if (!encrypted) OutlinedButton(onClick = {
                prefs.protectBankSms = !bankProtected
                bankProtected = prefs.protectBankSms
            }) { Text(if (bankProtected) "Банкны SMS-г энгийн горимоор илгээх" else "Банкны SMS-г шифрлэж илгээх") }
            if (!encrypted) Button(enabled = work == null, onClick = {
                notice = null
                work = scope.launch(start = CoroutineStart.LAZY) {
                    try { notice = session.verifyShadow() }
                    catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
                    catch (_: Exception) { notice = "Хуулбарыг шалгаж чадсангүй. Холболт болон хувилбарын зөрүүг шалгана уу." }
                    finally { work = null }
                }
                work?.start()
            }) { Text("Шифрлэсэн хуулбар шалгах") }
            notice?.let { Muted(it) }
            OutlinedButton(onClick = { work?.cancel(); clear(); session.forgetVault() }) { Text("Түгжих") }
        } else {
            Muted(if (encrypted) "Нууц үг болон Secret Key-гээ оруулна уу. Дараагийн удаа энэ итгэмжлэгдсэн төхөөрөмж дээр Life автоматаар нээгдэнэ."
                else "Сан түгжээтэй. Life Issuer порталд үүсгэсэн сангаа энэ төхөөрөмж дээр нээнэ.")
            if (work == null) {
                if (!recovery) VaultField(password, 1024, "Нууц үг")
                VaultField(key, if (recovery) 47 else 51, if (recovery) "Сангийн сэргээх түлхүүр (LV1-…)" else "Secret Key")
                Button(
                    enabled = if (recovery) key.text.length == 47 else password.text.isNotEmpty() && key.text.length == 51,
                    onClick = {
                        val input = if (recovery) VaultInput.Recovery(key.text.toString())
                            else VaultInput.Credential(password.text.toString(), key.text.toString())
                        clear()
                        work = scope.launch(start = CoroutineStart.LAZY) {
                            try {
                                notice = session.unlockVault(input)
                            } finally {
                                work = null
                            }
                        }
                        work?.start()
                    },
                ) { Text(if (encrypted) "Нүүр рүү орох" else "Санг нээх") }
                TextButton(onClick = { clear(); recovery = !recovery }) {
                    Text(if (recovery) "Нууц үг, Secret Key ашиглах" else "Сэргээх түлхүүр ашиглах")
                }
                notice?.let { Muted(it) }
            } else {
                Muted("Түлхүүрийг шалгаж байна…")
                OutlinedButton(onClick = { work?.cancel(); session.lockVault() }) { Text("Цуцлах") }
            }
        }
        if (!encrypted) Muted("Туршилтын хуулбарыг шалгахад эх өгөгдөл өөрчлөгдөхгүй.")
    }
}

@Composable
private fun VaultField(state: TextFieldState, limit: Int, label: String) {
    OutlinedSecureTextField(
        state = state,
        label = { Text(label) },
        inputTransformation = InputTransformation.maxLengthReject(limit),
        textObfuscationMode = TextObfuscationMode.Hidden,
    )
}
