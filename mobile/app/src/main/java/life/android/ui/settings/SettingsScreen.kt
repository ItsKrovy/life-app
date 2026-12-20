package life.android.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import life.android.R
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import life.android.BuildConfig
import life.android.security.VaultSettings
import life.android.data.LifeState
import life.android.data.DEFAULT_BASE_URL
import life.android.data.LOCAL_EMULATOR_URL
import life.android.data.LiveStatus
import life.android.data.formatStamp
import life.android.ui.LifeViewModel
import life.android.ui.components.Eyebrow
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.spend.BetPauseDialog
import life.android.ui.theme.lifeColors

@Composable
fun SettingsScreen(
    vm: LifeViewModel,
    state: LifeState,
    dark: Boolean,
) {
    val colors = lifeColors
    val prefs = vm.prefs
    var pauseOpen by rememberSaveable { mutableStateOf(false) }
    if (pauseOpen) BetPauseDialog(prefs, prefs.baseUrl, onDismiss = { pauseOpen = false })
    var url by rememberSaveable(prefs.baseUrl) { mutableStateOf(prefs.baseUrl) }
    val urlError by vm.authError.collectAsStateWithLifecycle()
    val ready = state as? LifeState.Ready
    val snapshot = ready?.snapshot
    val commandState by vm.quickCommands.state.collectAsStateWithLifecycle()
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("Тохиргоо", color = colors.text, fontSize = 28.sp, fontWeight = FontWeight.Bold)
        if (BuildConfig.SECURITY_V2_VAULT_ENABLED) VaultSettings(vm.security, prefs)
        if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
            SmsSettings(vm, state)
            AboutCard(vm)
            OutlinedButton(onClick = vm::clearSecret) { Text("Бүртгэлээс гарах") }
            return@Column
        }
        LifeCard {
            Eyebrow("Шуурхай команд ба мэдэгдэл")
            OutlinedButton(onClick = { vm.openTab("quick-commands") }) { Text("Шуурхай команд") }
            OutlinedButton(onClick = { vm.openLifeInbox() }) {
                Text(if (commandState.unreadCount > 0) "Life Inbox · ${commandState.unreadCount} уншаагүй" else "Life Inbox")
            }
        }
        LifeCard {
            Eyebrow("Анхны тохиргоо")
            OutlinedButton(onClick = vm::reviewSetup) { Text("Тохиргоог дахин үзэх") }
        }
        life.android.desktop.DesktopControls(vm)

        LifeCard {
            Eyebrow("Холболт")
            Spacer(Modifier.height(8.dp))
            Text(
                when (ready?.live) {
                    LiveStatus.Live -> "Бодит цаг · Pusher холбогдсон"
                    LiveStatus.Connecting -> "Pusher-т холбогдож байна…"
                    LiveStatus.Manual -> "Амьд шинэчлэл байхгүй · синхронизацид шинэчлэх"
                    LiveStatus.Offline -> "Сүлжээгүй"
                    null -> "Холбогдоогүй"
                },
                color = colors.text,
                fontWeight = FontWeight.SemiBold,
            )
            snapshot?.let {
                Muted("Сүүлийн зураг ${formatStamp(it.generatedAt)}")
                Muted("Канал ${it.realtime.channel} · үйл явдал ${it.realtime.event}")
            }
        }

        LifeCard {
            Eyebrow("Сервер")
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = url,
                onValueChange = { url = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Үндсэн URL") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = colors.accent,
                    unfocusedBorderColor = colors.border,
                    focusedTextColor = colors.text,
                    unfocusedTextColor = colors.text,
                ),
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { url = DEFAULT_BASE_URL }) {
                    Text("Үндсэн сервер")
                }
                OutlinedButton(onClick = { url = LOCAL_EMULATOR_URL }) {
                    Text("Эмулятор (дотоод)")
                }
            }
            Spacer(Modifier.height(8.dp))
            Button(
                onClick = {
                    vm.setBaseUrl(url)
                },
                colors = ButtonDefaults.buttonColors(containerColor = colors.accentStrong, contentColor = androidx.compose.ui.graphics.Color.White),
            ) { Text("Хадгалж шинэчлэх") }
            urlError?.let { Muted(it) }
            Spacer(Modifier.height(6.dp))
            Muted("Үйлдвэрлэл бол ердийн сервер юм. Emulator нь компьютер дээр Android эмулятор хөгжүүлэхэд зориулагдсан. Серверийг өөрчлөх нь хадгалах үед хүчин төгөлдөр болно бөгөөд дахин гарын үсэг зурах шаардлагатай болно.")
        }

        LifeCard {
            ToggleRow("Бараан горим", "Вебийн шөнийн горимтой нийцнэ.", dark, vm::setDark)
        }
        NotificationSettings(vm)
        SmsSettings(vm, state)
        Diagnostics(vm, state)

        LifeCard {
            Eyebrow("Нууц түлхүүр")
            Spacer(Modifier.height(8.dp))
            Muted("Хэрэв сервер MOBILE_SECRET-ийг эргүүлвэл энд цэвэрлэж, шинэ үнэ цэнийг хавсаргана уу.")
            Spacer(Modifier.height(10.dp))
            Button(
                onClick = { vm.clearSecret() },
                colors = ButtonDefaults.buttonColors(containerColor = colors.bad, contentColor = androidx.compose.ui.graphics.Color.White),
            ) { Text("Нууц түлхүүр арилгах") }
        }

        AboutCard(vm, snapshot?.spend?.archives?.size)
        TextButton(onClick = { pauseOpen = true }) {
            Text("Бооцоо тавимаар байна", color = colors.muted)
        }
        Spacer(Modifier.height(28.dp))
    }
}

@Composable
private fun AboutCard(vm: LifeViewModel, archiveCount: Int? = null) {
    LifeCard {
        Eyebrow("Тухай")
        Spacer(Modifier.height(8.dp))
        Image(
            painterResource(R.drawable.brand_photo),
            contentDescription = "Миний хувийн орон зайн лого",
            modifier = Modifier.size(56.dp).clip(RoundedCornerShape(14.dp)),
        )
        Text("Миний хувийн орон зай ${BuildConfig.VERSION_NAME}", color = lifeColors.text, fontWeight = FontWeight.SemiBold)
        Muted("Life-ийн Android апп. Үндсэн валют ₮.")
        AppUpdateControls(vm.updates)
        archiveCount?.let { Muted("Сервер дээр ${it} архивчилсан цикл${if (it == 1) "" else "s"}") }
    }
}

@Composable
internal fun ToggleRow(title: String, sub: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    val colors = lifeColors
    Row(
        Modifier.fillMaxWidth().padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, color = colors.text, fontWeight = FontWeight.Medium)
            Muted(sub)
        }
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            colors = SwitchDefaults.colors(
                checkedTrackColor = colors.accentStrong,
                checkedThumbColor = androidx.compose.ui.graphics.Color.White,
            ),
        )
    }
}
