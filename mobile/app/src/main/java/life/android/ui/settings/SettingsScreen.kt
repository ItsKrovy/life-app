package life.android.ui.settings

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import life.android.BuildConfig
import life.android.data.LifeState
import life.android.notify.BatteryExemption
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
import life.android.update.AppUpdates
import life.android.update.UpdateStatus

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
    val context = LocalContext.current
    var url by rememberSaveable(prefs.baseUrl) { mutableStateOf(prefs.baseUrl) }
    var notifs by rememberSaveable { mutableStateOf(prefs.notificationsEnabled) }
    var billReminders by rememberSaveable { mutableStateOf(prefs.billRemindersEnabled) }
    var listen by rememberSaveable { mutableStateOf(prefs.keepListening) }
    var smsToggle by rememberSaveable { mutableStateOf(prefs.smsSubmitEnabled) }
    var smsSenders by rememberSaveable { mutableStateOf(prefs.smsAllowedSenders) }
    var savedSmsSenders by rememberSaveable { mutableStateOf(prefs.smsAllowedSenders) }
    var smsSecret by rememberSaveable { mutableStateOf("") }
    var smsVisible by rememberSaveable { mutableStateOf(false) }
    var smsSaved by remember { mutableStateOf(vm.smsSecretSet) }
    var smsGranted by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECEIVE_SMS) ==
                PackageManager.PERMISSION_GRANTED,
        )
    }
    var smsReadGranted by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) ==
                PackageManager.PERMISSION_GRANTED,
        )
    }
    val lifecycleOwner = LocalLifecycleOwner.current
    var unrestricted by remember { mutableStateOf(BatteryExemption.isUnrestricted(context)) }
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                unrestricted = BatteryExemption.isUnrestricted(context)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    val batteryPrompt = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { unrestricted = BatteryExemption.isUnrestricted(context) }
    val smsPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { granted ->
        smsGranted = granted[Manifest.permission.RECEIVE_SMS] == true ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECEIVE_SMS) ==
            PackageManager.PERMISSION_GRANTED
        smsReadGranted = granted[Manifest.permission.READ_SMS] == true ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) ==
            PackageManager.PERMISSION_GRANTED
    }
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
        LifeCard {
            Eyebrow("Шуурхай команд ба мэдэгдэл")
            OutlinedButton(onClick = { vm.openTab("quick-commands") }) { Text("Шуурхай команд") }
            OutlinedButton(onClick = { vm.openLifeInbox() }) {
                Text(if (commandState.unreadCount > 0) "Life Inbox · ${commandState.unreadCount} уншаагүй" else "Life Inbox")
            }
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
                    vm.refresh()
                },
                colors = ButtonDefaults.buttonColors(containerColor = colors.accentStrong, contentColor = androidx.compose.ui.graphics.Color.White),
            ) { Text("Хадгалж шинэчлэх") }
            Spacer(Modifier.height(6.dp))
            Muted("Үйлдвэрлэл бол ердийн сервер юм. Emulator нь компьютер дээр Android эмулятор хөгжүүлэхэд зориулагдсан. Серверийг өөрчлөх нь хадгалах үед хүчин төгөлдөр болно бөгөөд дахин гарын үсэг зурах шаардлагатай болно.")
        }

        LifeCard {
            ToggleRow("Бараан горим", "Веб хабарын шөнийн дүр төрхтэй нийцсэн", dark) { vm.setDark(it) }
            ToggleRow(
                "Аппликейшн доторх зардлын баннер",
                "Аппликейшн дээр шинэ зардлыг 3 секундын турш харуулах. Амьд нийт дүнг чимээгүйгээр шинэчлэх.",
                notifs,
            ) {
                notifs = it
                vm.setNotifications(it)
            }
            ToggleRow("Төлбөрийн сануулга", "8:00 AM the day before, using your phone’s timezone", billReminders) {
                billReminders = it
                vm.setBillReminders(it)
            }
            if (billReminders) {
                Muted("Төлбөрүүд фондоо синхронижуулагддаг. Санамж санамжуулалт нь оффлайн үед хамгийн сүүлд синхронижуулсан хуулбараас ажиллах болно.")
                if (Build.VERSION.SDK_INT >= 31) {
                    val alarmManager = context.getSystemService(android.app.AlarmManager::class.java)
                    Muted(if (alarmManager.canScheduleExactAlarms()) "Санамж санамжийн цаг хугацааг тодорхойлоход зөвшөөрөгдсөн." else "Өглөөний 8:00 цагт хүргэхэд сэрэмжлүүлэг, сануулгаг зөвшөөрнө. Үгүй бол Android сануулгаг хойшлуулж магадгүй юм.")
                    OutlinedButton(onClick = {
                        context.startActivity(android.content.Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            android.net.Uri.parse("package:${context.packageName}")))
                    }) { Text("Сэрүүлэг, сануулга") }
                }
                OutlinedButton(onClick = {
                    context.startActivity(android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName))
                }) { Text("Мэдэгдлийн зөвшөөрөл") }
            }
            ToggleRow(
                "Цаашид сонсоорой",
                "Аппликейшнийг нээх шаардлагагүй байхын тулд амьд нийт дүн бүхий статусын мэдэгдэл",
                listen,
            ) {
                listen = it
                vm.setKeepListening(it)
            }
            if (unrestricted) {
                Muted("Батарейны хязгааргүй хэрэглээ идэвхтэй.")
            } else {
                Muted("Android энэ аппликейшнийг унтах боломжтой хэвээр байна. Сонсох нь зогсохгүй байхын тулд хязгаарлалтгүй батарей ашиглахыг зөвшөөрнө.")
                OutlinedButton(onClick = {
                    runCatching { batteryPrompt.launch(BatteryExemption.requestIntent(context)) }
                }) { Text("Батарейн хязгаарлалтыг арилгах") }
            }
            if (Build.VERSION.SDK_INT >= 33 && !vm.notifier.canPost()) {
                Muted("Мэдэгдлийн зөвшөөрөл хаалттай байна. Утасны тохиргооноос зөвшөөрнө үү.")
            }
        }

        LifeCard {
            Eyebrow("Банк SMS реле")
            Spacer(Modifier.height(8.dp))
            Muted("Таны зөвшөөрөгдсөн илгээгчдээс SMS-ийг автоматаар дамжуулна. Урьдчилсан байдлаар унтраасан; хоёр нууцыг шаарддаг. Вэб дээрх тэнцлийг шинэчлэх нь мөн захиалгын санг унших шаардлагатай.")
            ToggleRow(
                "Реле банк SMS",
                when {
                    smsGranted && smsReadGranted -> "Сонсох + хүлээн авах хайрцаг унших"
                    smsGranted -> "Дамжуулалт идэвхтэй. Үлдэгдэл шинэчлэхийн тулд SMS унших эрх өгнө үү."
                    else -> "SMS зөвшөөрөл олгоогүй"
                },
                smsToggle,
            ) {
                smsToggle = it
                vm.setSmsSubmit(it)
                if (it && (!smsGranted || !smsReadGranted)) {
                    smsPermission.launch(
                        arrayOf(Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_SMS),
                    )
                }
            }
            if (!smsGranted || !smsReadGranted) {
                Muted("Реле мессежийг хүлээн авах боломжтой болохын тулд SMS-д хандах боломжийг олгож, тэнцлийг шинэчлэх нь хамгийн сүүлийн үеийн банкны SMS-г унших боломжтой болно.")
            }
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = smsSenders,
                onValueChange = { smsSenders = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Зөвшөөрсөн илгээгчид") },
                placeholder = { Text("TDB") },
                minLines = 2,
                maxLines = 4,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = colors.accent,
                    unfocusedBorderColor = colors.border,
                    focusedTextColor = colors.text,
                    unfocusedTextColor = colors.text,
                ),
            )
            Muted("Бэлэг тэмдэг эсвэл шинэ шугамуудтайгаар дугаар эсвэл илгээгчийн нэрийг тусгаарлах. Бэлэг тэмдэгт, орон зай, тэмдэглэгээг үл тоомсорлож илгээгчийг бүрэн нийцүүлнэ. Бусдсан жагсаалт нь бүх SMS-ийн ачааллыг хаадаг.")
            Button(
                onClick = {
                    vm.setSmsAllowedSenders(smsSenders)
                    smsSenders = prefs.smsAllowedSenders
                    savedSmsSenders = smsSenders
                },
                enabled = smsSenders.trim() != savedSmsSenders,
                colors = ButtonDefaults.buttonColors(
                    containerColor = colors.accentStrong,
                    contentColor = androidx.compose.ui.graphics.Color.White,
                ),
            ) { Text(if (smsSenders.trim() == savedSmsSenders) "Илгээгчдийг хадгаллаа" else "Илгээгчдийг хадгалах") }
            Muted("Энэ жагсаалт энэ утсанд үлдэж, мөн шинэчлэлийн тэнцлийг хязгаарладаг. Цахилгаан эрчим хүчний хариултанд 137004-ийг нэмнэ үү.")
            snapshot?.spend?.settings?.smsSender?.takeIf { it.isNotBlank() }?.let { sender ->
                Muted("Вэб тэнцвэрийг шинэчлэх илгээгч: ${sender}. Энэ нь дээр зөвшөөрөгдөх ёстой.")
            }
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = smsSecret,
                onValueChange = { smsSecret = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text(if (smsSaved) "SMS нууц · хадгалагдсан" else "SMS нууц") },
                placeholder = { Text("SMS_SECRET") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                visualTransformation = if (smsVisible) VisualTransformation.None else PasswordVisualTransformation(),
                trailingIcon = {
                    IconButton(onClick = { smsVisible = !smsVisible }) {
                        Icon(
                            if (smsVisible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = null,
                            tint = colors.muted,
                        )
                    }
                },
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = colors.accent,
                    unfocusedBorderColor = colors.border,
                    focusedTextColor = colors.text,
                    unfocusedTextColor = colors.text,
                ),
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        vm.saveSmsSecret(smsSecret)
                        smsSecret = ""
                        smsSaved = true
                    },
                    enabled = smsSecret.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accentStrong,
                        contentColor = androidx.compose.ui.graphics.Color.White,
                    ),
                ) { Text("Нууц түлхүүр хадгалах") }
                OutlinedButton(
                    onClick = {
                        vm.clearSmsSecret()
                        smsSaved = false
                    },
                    enabled = smsSaved,
                ) { Text("Арилгах") }
            }
            Spacer(Modifier.height(6.dp))
            Muted("SMS_SECRET болон MOBILE_SECRET тохиргоог дуусгасан байх шаардлагатай. Сервер ижил мессежийг устгадаг тул MacroDroid нь нөөцөөр ажиллах боломжтой.")
        }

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

        LifeCard {
            Eyebrow("Тухай")
            Spacer(Modifier.height(8.dp))
            Image(
                painterResource(R.drawable.brand_photo),
                contentDescription = "Миний хувийн орон зайн лого",
                modifier = Modifier.size(56.dp).clip(RoundedCornerShape(14.dp)),
            )
            Text("Миний хувийн орон зай ${BuildConfig.VERSION_NAME}", color = colors.text, fontWeight = FontWeight.SemiBold)
            Muted("Life-ийн Android апп. Үндсэн валют ₮.")
            if (vm.updates.enabled) AppUpdateControls(vm.updates)
            snapshot?.spend?.archives?.size?.let { Muted("Сервер дээр ${it} архивчилсан цикл${if (it == 1) "" else "s"}") }
        }
        TextButton(onClick = { pauseOpen = true }) {
            Text("Бооцоо тавимаар байна", color = colors.muted)
        }
        Spacer(Modifier.height(28.dp))
    }
}

@Composable
private fun AppUpdateControls(updates: AppUpdates) {
    val context = LocalContext.current
    val update by updates.state.collectAsStateWithLifecycle()
    val text = when (update.status) {
        UpdateStatus.Idle -> null
        UpdateStatus.Checking -> "Шинэчлэл шалгаж байна…"
        UpdateStatus.Current -> "Хамгийн сүүлийн хувилбар суусан байна."
        UpdateStatus.Permission -> "Шинэ хувилбар ${update.version} бэлэн байна."
        UpdateStatus.Installing -> "${update.version} хувилбарыг суулгаж байна…"
        UpdateStatus.Confirm -> "${update.version} хувилбарыг суулгахыг баталгаажуулна уу."
        UpdateStatus.Ready -> "${update.version} хувилбар суулгахад бэлэн байна."
        UpdateStatus.Failed -> "Шинэчлэл амжилтгүй боллоо. Дахин оролдоно уу."
    }
    Spacer(Modifier.height(8.dp))
    text?.let { Muted(it) }
    when {
        update.status == UpdateStatus.Confirm -> {
            OutlinedButton(onClick = {
                updates.confirmationIntent()?.let(context::startActivity)
            }) { Text("Суулгах") }
        }
        !updates.canInstall() -> {
            Muted("Автомат шинэчлэлд Life-д апп суулгах зөвшөөрөл өгнө үү.")
            OutlinedButton(onClick = { context.startActivity(updates.permissionIntent()) }) {
                Text("Суулгах зөвшөөрөл өгөх")
            }
        }
        else -> {
            OutlinedButton(
                onClick = { updates.check(userRequested = true) },
                enabled = update.status != UpdateStatus.Checking && update.status != UpdateStatus.Installing,
            ) { Text(if (update.status == UpdateStatus.Ready) "Суулгах" else "Шинэчлэл шалгах") }
        }
    }
}

@Composable
private fun ToggleRow(title: String, sub: String, checked: Boolean, onChange: (Boolean) -> Unit) {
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
