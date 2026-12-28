package life.android.ui.settings

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import life.android.BuildConfig
import life.android.data.LifeState
import life.android.data.formatStamp
import life.android.data.snapshotOrNull
import life.android.desktop.DesktopState
import life.android.notify.BillReminders
import life.android.notify.ExpenseNotifier
import life.android.quickcommand.QuickCommandState
import life.android.quickcommand.SystemMessageNotifier
import life.android.sms.SmsSenderFilter
import life.android.ui.LifeViewModel
import life.android.ui.components.Eyebrow
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.setup.FeatureAccess
import life.android.ui.setup.SmsRelayStatus
import life.android.ui.setup.smsStatus
import java.time.Instant

@Composable
internal fun PermissionAction(vm: LifeViewModel, permission: String, label: String, channel: String? = null) {
    val context = LocalContext.current
    val request = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions(), vm::recordPermissionResults)
    OutlinedButton(onClick = {
        val notifications = permission == Manifest.permission.POST_NOTIFICATIONS
        val uri = Uri.fromParts("package", context.packageName, null)
        val intent = when {
            channel != null -> Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                .putExtra(Settings.EXTRA_CHANNEL_ID, channel)
            notifications -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri)
        }
        if (channel != null || vm.prefs.permissionDenied(permission) ||
            (notifications && (Build.VERSION.SDK_INT < 33 || vm.access.value.notificationPermission))) {
            runCatching { context.startActivity(intent) }
        } else {
            request.launch(arrayOf(permission))
        }
    }) { Text(label) }
}

@Composable
internal fun SmsSettings(vm: LifeViewModel, state: LifeState) {
    val revision by vm.configurationRevision.collectAsStateWithLifecycle()
    val access by vm.access.collectAsStateWithLifecycle()
    val prefs = vm.prefs
    val enabled = remember(revision) { prefs.smsSubmitEnabled }
    val balance = remember(revision) { prefs.smsBalanceEnabled }
    val saved = remember(revision) { vm.smsSecretSet }
    val savedSenders = remember(revision) { prefs.smsAllowedSenders }
    var senders by rememberSaveable(savedSenders) { mutableStateOf(savedSenders) }
    var secret by remember { mutableStateOf("") }
    val status = relayStatus(vm, state)
    val heldSms by vm.heldSms.collectAsStateWithLifecycle()
    LifeCard {
        Eyebrow("Банкны SMS")
        Muted("Зөвшөөрсөн илгээгчдийн дэмжигдсэн гүйлгээ болон цахилгааны SMS-ийг таны сервер рүү дамжуулна. Зөвшөөрсөн банкны SMS-ээр вебээс үлдэгдэл шинэчилж болно.")
        state.snapshotOrNull()?.spend?.bankSwitch?.let { transfer ->
            when (transfer.status) {
                "pending" -> {
                    Muted("Банк солих · TDB болон ${transfer.sender}-г хоёуланг нь зөвшөөрнө үү.")
                    if (transfer.incoming == null || transfer.outgoing == null) {
                        val scan by vm.inboxStatus.collectAsStateWithLifecycle()
                        if (transfer.correction != null) Muted("Зассан дүнг хүлээн авлаа.")
                        Muted("SMS хайх хугацаа · ${formatStamp(transfer.startedAt)} – ${formatStamp(transfer.expiresAt)} (утасны цагаар)")
                        Muted("Илгээгч, цаг эсвэл дүн зөрвөл веб эсвэл Windows дээр “Шилжүүлсэн дүнг засах” хэсгийг нээнэ үү. Мөнгө дахин бүү шилжүүлээрэй.")
                        if (senders.trim() != savedSenders) Muted("Эхлээд илгээгчдээ хадгална уу.")
                        OutlinedButton(enabled = !scan.busy && senders.trim() == savedSenders,
                            onClick = { vm.checkSwitchReceipts(transfer.id) }) {
                            Text(if (scan.busy) "SMS шалгаж байна…" else "Хоёр SMS шалгах")
                        }
                        scan.message?.let { Muted(it) }
                    }
                    Muted("TDB ${if (transfer.outgoing == null) "…" else "✓"} · Голомт ${if (transfer.incoming == null) "…" else "✓"}")
                    if (transfer.incoming != null && transfer.outgoing != null) Muted("Хоёр SMS бүртгэгдлээ. Веб эсвэл Windows дээр батална уу.")
                }
                "completed" -> Muted("Голомт банк · ${transfer.sender}. Жагсаалтаас зөвхөн TDB-г хасаад хадгална уу.")
                "reverted" -> Muted("Шилжилтийг буцаасан. Өмнөх илгээгчдээ шалгана уу.")
            }
        }
        ToggleRow("Шинэ SMS дамжуулах", status.label, enabled, vm::setSmsSubmit)
        if (heldSms > 0) Muted("Дамжуулаагүй SMS · $heldSms. Эдгээр SMS төхөөрөмж дээр шифрлэгдсэн хэвээр байна.")
        ToggleRow("Вебээс үлдэгдэл шинэчлэх",
            if (!balance) "Унтраалттай" else if (!access.readSms) "SMS унших зөвшөөрөл дутуу"
            else "Веб хүсэлт ирэхэд дэмжигдсэн банкны SMS-ийг уншина.",
            balance, vm::setSmsBalance)
        if (enabled && !access.receiveSms) {
            Muted("Шинэ гүйлгээ бүртгэхийн тулд SMS хүлээн авахыг зөвшөөрнө үү.")
            PermissionAction(vm, Manifest.permission.RECEIVE_SMS, "SMS хүлээн авахыг зөвшөөрөх")
        }
        if (balance && !access.readSms) {
            Muted("Үлдэгдэл шинэчлэхэд зөвшөөрсөн банкны SMS-ийг унших эрх шаардлагатай.")
            PermissionAction(vm, Manifest.permission.READ_SMS, "SMS уншихыг зөвшөөрөх")
        }
        Muted("Хүлээн авах · ${permissionLabel(access.receiveSms)}. Унших · ${permissionLabel(access.readSms)}.")
        OutlinedTextField(
            value = senders,
            onValueChange = { senders = it },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Зөвшөөрсөн илгээгчид") },
            supportingText = { Text("Нэр, дугаарыг таслал эсвэл шинэ мөрөөр тусгаарлана. Голомтын SMS дээрх 132525 эсвэл GolomtBank-ийг сонгоно. Цахилгааны дугаар 137004.") },
        )
        OutlinedButton(onClick = { vm.setSmsAllowedSenders(senders) }, enabled = senders.trim() != savedSenders) {
            Text("Илгээгчдийг хадгалах")
        }
        state.snapshotOrNull()?.spend?.settings?.smsSender?.takeIf { it.isNotBlank() }?.let {
            Muted("Вебээс үлдэгдэл шинэчлэхэд сонгосон илгээгч · $it")
        }
        if (!life.android.BuildConfig.SECURITY_V2) {
            OutlinedTextField(
                value = secret,
                onValueChange = { secret = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text(if (saved) "SMS_SECRET · хадгалсан" else "SMS_SECRET") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                visualTransformation = PasswordVisualTransformation(),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(enabled = secret.isNotBlank(), onClick = {
                    vm.saveSmsSecret(secret)
                    if (vm.smsSecretSet) secret = ""
                }) { Text("Хадгалах") }
                if (saved) OutlinedButton(onClick = vm::clearSmsSecret) { Text("Арилгах") }
            }
            if (enabled && saved && status != SmsRelayStatus.Checking) {
                OutlinedButton(onClick = vm::verifySms) { Text("SMS холболт шалгах") }
            }
        }
    }
}

@Composable
internal fun NotificationSettings(vm: LifeViewModel) {
    val revision by vm.configurationRevision.collectAsStateWithLifecycle()
    val access by vm.access.collectAsStateWithLifecycle()
    val commands by vm.quickCommands.state.collectAsStateWithLifecycle()
    val running by vm.dashboardRunning.collectAsStateWithLifecycle()
    val prefs = vm.prefs
    val listening = remember(revision) { prefs.keepListening }
    val reminders = remember(revision) { prefs.billRemindersEnabled }
    val expenseBanner = remember(revision) { prefs.notificationsEnabled }
    val context = LocalContext.current

    LifeCard {
        Eyebrow("Мэдэгдэл ба арын ажиллагаа")
        ToggleRow("Зарлагын баннер", "Шинэ зарлагыг апп дотор 3 секунд харуулна.", expenseBanner, vm::setNotifications)
        ToggleRow("Самбарын байнгын мэдэгдэл", "Мэдэгдэл дээр шинэчлэгдсэн нийт дүнг харуулна.", listening, vm::setKeepListening)
        ToggleRow("Төлбөрийн сануулга", "Төлөх өдрийн өмнөх өглөө сануулна.", reminders, vm::setBillReminders)
        ToggleRow("Life Inbox мэдэгдэл", "Системийн шинэ мессежийг Android мэдэгдлээр харуулна.", commands.systemNotifications, vm.quickCommands::setSystemNotifications)
        PermissionWarningContent(vm, access, listening, reminders, commands.systemNotifications, false, false)
        Muted("Самбар · ${dashboardLabel(listening, access, running)}")
        Muted("Төлбөр · ${if (!reminders) "Унтраалттай" else if (!access.bills) "Мэдэгдэл хаалттай" else if (access.exactAlarms) "Товлосон цагт" else "Android сануулгыг хойшлуулж болно"}")
        Muted("Life Inbox · ${if (!commands.systemNotifications) "Унтраалттай" else if (!access.inbox) "Мэдэгдэл хаалттай" else if (!commands.inboxLoaded) "Серверийн мэдээллийг хүлээж байна" else "Идэвхтэй"}")
        if (reminders && access.bills && !access.exactAlarms && Build.VERSION.SDK_INT >= 31) {
            OutlinedButton(onClick = {
                val uri = Uri.fromParts("package", context.packageName, null)
                runCatching { context.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, uri)) }
            }) { Text("Яг товлосон цагт сануулах") }
        }
        if (listening) {
            Muted(if (access.unrestricted) "Батарейн хязгаарлалтгүй." else "Android арын ажиллагааг хязгаарлаж болно.")
        }
    }
}

@Composable
internal fun PermissionWarnings(vm: LifeViewModel) {
    val revision by vm.configurationRevision.collectAsStateWithLifecycle()
    val access by vm.access.collectAsStateWithLifecycle()
    val commands by vm.quickCommands.state.collectAsStateWithLifecycle()
    val prefs = vm.prefs
    val listening = remember(revision) { prefs.keepListening }
    val reminders = remember(revision) { prefs.billRemindersEnabled }
    val sms = remember(revision) { prefs.smsSubmitEnabled }
    val balance = remember(revision) { prefs.smsBalanceEnabled }
    if ((listening && !access.dashboard) || (reminders && !access.bills) ||
        (commands.systemNotifications && !access.inbox) || (sms && !access.receiveSms) || (balance && !access.readSms)
    ) {
        LifeCard {
            Eyebrow("Зөвшөөрөл шаардлагатай")
            PermissionWarningContent(vm, access, listening, reminders, commands.systemNotifications, sms, balance)
        }
    }
}

@Composable
private fun PermissionWarningContent(
    vm: LifeViewModel, access: FeatureAccess, dashboard: Boolean, bills: Boolean, inbox: Boolean, sms: Boolean, balance: Boolean,
) {
    if (sms && !access.receiveSms) {
        Muted("Банкны SMS дамжуулах зөвшөөрөл дутуу байна.")
        PermissionAction(vm, Manifest.permission.RECEIVE_SMS, "SMS хүлээн авахыг зөвшөөрөх")
    }
    if (balance && !access.readSms) {
        Muted("Вебээс үлдэгдэл шинэчлэх зөвшөөрөл дутуу байна.")
        PermissionAction(vm, Manifest.permission.READ_SMS, "SMS уншихыг зөвшөөрөх")
    }
    val blocked = listOfNotNull(
        ExpenseNotifier.CHANNEL_LISTEN.takeIf { dashboard && !access.dashboard }?.let { it to "Самбар" },
        BillReminders.CHANNEL.takeIf { bills && !access.bills }?.let { it to "Төлбөрийн сануулга" },
        SystemMessageNotifier.CHANNEL_ID.takeIf { inbox && !access.inbox }?.let { it to "Life Inbox" },
    )
    if (blocked.isEmpty()) return
    if (!access.notifications) {
        Muted("Мэдэгдэл хаалттай · ${blocked.joinToString { it.second }}")
        PermissionAction(vm, Manifest.permission.POST_NOTIFICATIONS, "Мэдэгдэл зөвшөөрөх")
    } else for ((channel, name) in blocked) {
        PermissionAction(vm, Manifest.permission.POST_NOTIFICATIONS, "$name · мэдэгдэл хаалттай", channel)
    }
}

@Composable
internal fun relayStatus(vm: LifeViewModel, state: LifeState): SmsRelayStatus {
    val revision by vm.configurationRevision.collectAsStateWithLifecycle()
    val access by vm.access.collectAsStateWithLifecycle()
    val credential by vm.smsCredential.collectAsStateWithLifecycle()
    return remember(revision, access, credential, state) {
        smsStatus(vm.prefs.smsSubmitEnabled, vm.smsSecretSet, SmsSenderFilter.hasSenders(vm.prefs.smsAllowedSenders),
            state is LifeState.Ready && !state.fromCache, access, credential, vm.prefs.smsBalanceEnabled)
    }
}

internal fun permissionLabel(granted: Boolean) = if (granted) "Зөвшөөрсөн" else "Зөвшөөрөөгүй"

internal fun dashboardLabel(enabled: Boolean, access: FeatureAccess, running: Boolean) = when {
    !enabled -> "Унтраалттай"
    !access.dashboard -> "Мэдэгдэл хаалттай"
    !running -> "Арын үйлчилгээ ажиллахгүй байна"
    else -> "Арын үйлчилгээ ажиллаж байна"
}

internal fun quickCommandLabel(state: QuickCommandState, access: FeatureAccess, dashboard: Boolean) = when {
    !state.enabled -> "Унтраалттай"
    !access.dashboard -> "Самбарын мэдэгдэл хаалттай"
    !dashboard -> "Арын самбар идэвхгүй"
    !state.commandAvailable || state.commands.none { it.available } -> "Серверийн командын жагсаалт бэлэн болоогүй"
    else -> "Мэдэгдлээс команд оруулах боломжтой"
}

internal fun desktopLabel(state: DesktopState) = when {
    state.error != null -> "Компьютерийн мэдээлэл авах боломжгүй"
    state.busy -> "Компьютерийн мэдээллийг шалгаж байна…"
    !state.loaded -> "Шалгаагүй"
    state.devices.isEmpty() -> "Бүртгэлтэй компьютер алга"
    state.devices.none { it.enabled } -> "Алсын унтраалт идэвхгүй"
    else -> "Алсын унтраалт идэвхтэй · компьютерийн онлайн төлөв тодорхойгүй"
}

@Composable
private fun InstallSource(): String {
    val context = LocalContext.current
    val source = remember(context) {
        runCatching {
            if (Build.VERSION.SDK_INT >= 30) context.packageManager.getInstallSourceInfo(context.packageName).installingPackageName
            else {
                @Suppress("DEPRECATION")
                context.packageManager.getInstallerPackageName(context.packageName)
            }
        }.getOrNull()
    }
    return when (source) {
        "com.android.vending" -> "Google Play"
        null -> "Тодорхойгүй"
        else -> source
    }
}

@Composable
internal fun Diagnostics(vm: LifeViewModel, state: LifeState) {
    val revision by vm.configurationRevision.collectAsStateWithLifecycle()
    val access by vm.access.collectAsStateWithLifecycle()
    val commands by vm.quickCommands.state.collectAsStateWithLifecycle()
    val desktop by vm.desktop.state.collectAsStateWithLifecycle()
    val running by vm.dashboardRunning.collectAsStateWithLifecycle()
    val status = relayStatus(vm, state)
    val smsSaved = remember(revision) { vm.smsSecretSet }
    val lastSms = remember(revision) { vm.prefs.lastSmsSubmission }
    LifeCard {
        Eyebrow("Оношилгоо")
        Muted("Хувилбар · ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}) · ${if (BuildConfig.FLAVOR == "play") "Play" else "Direct"}")
        Muted("Суулгасан эх үүсвэр · ${InstallSource()}")
        Muted("Сервер · ${connectionLabel(state)}")
        Muted("SMS хүлээн авах · ${permissionLabel(access.receiveSms)}")
        Muted("SMS унших · ${permissionLabel(access.readSms)}")
        Muted("SMS реле · ${status.label}")
        Muted("SMS нууц · ${if (smsSaved) "Хадгалсан" else "Тохируулаагүй"}")
        Muted("Сүүлийн амжилттай SMS · ${if (lastSms > 0) formatStamp(Instant.ofEpochMilli(lastSms).toString()) else "Бүртгэл алга"}")
        Muted("Android мэдэгдэл · ${permissionLabel(access.notifications)}")
        Muted("Шуурхай команд · ${quickCommandLabel(commands, access, running)}")
        Muted("Компьютер · ${desktopLabel(desktop)}")
        Muted("Арын ажиллагаа · ${dashboardLabel(vm.prefs.keepListening, access, running)}")
        UpdateStatusText(vm.updates)
    }
}

internal fun connectionLabel(state: LifeState) = when (state) {
    is LifeState.Ready -> if (state.fromCache) "Хадгалсан өгөгдөл" else "Холбогдсон"
    is LifeState.Loading -> "Холбогдож байна…"
    else -> "Холбогдоогүй"
}
