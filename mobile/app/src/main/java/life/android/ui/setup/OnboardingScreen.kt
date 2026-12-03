package life.android.ui.setup

import android.Manifest
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import life.android.data.LifeState
import life.android.data.SetupStep
import life.android.ui.LifeViewModel
import life.android.ui.components.Eyebrow
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.settings.NotificationSettings
import life.android.ui.settings.PermissionAction
import life.android.ui.settings.SmsSettings
import life.android.ui.settings.ToggleRow
import life.android.ui.settings.UpdateStatusText
import life.android.ui.settings.connectionLabel
import life.android.ui.settings.dashboardLabel
import life.android.ui.settings.desktopLabel
import life.android.ui.settings.permissionLabel
import life.android.ui.settings.quickCommandLabel
import life.android.ui.settings.relayStatus
import life.android.ui.theme.lifeColors

@Composable
internal fun OnboardingScreen(vm: LifeViewModel, state: LifeState.Ready, step: SetupStep, skipped: Set<SetupStep>) {
    val title = when (step) {
        SetupStep.CONNECTION -> "Life-тэй холбогдох"
        SetupStep.SMS -> "Банкны SMS"
        SetupStep.NOTIFICATIONS -> "Мэдэгдэл ба арын ажиллагаа"
        SetupStep.COMMANDS -> "Шуурхай команд"
        SetupStep.DESKTOP -> "Компьютерийн холболт"
        SetupStep.REVIEW -> "Тохиргоогоо шалгах"
    }
    BackHandler(step != SetupStep.CONNECTION, onBack = vm::previousSetupStep)
    Column(
        Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Muted("Алхам ${step.ordinal + 1} / ${SetupStep.entries.size}")
        LinearProgressIndicator(
            progress = { (step.ordinal + 1f) / SetupStep.entries.size },
            modifier = Modifier.fillMaxWidth(),
            color = lifeColors.accent,
        )
        Text(title, color = lifeColors.text, fontSize = 26.sp, fontWeight = FontWeight.Bold)
        key(step) {
            Column(
                Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                when (step) {
                    SetupStep.CONNECTION -> LifeCard {
                        Muted("Сервер · ${vm.prefs.baseUrl}")
                        Muted(connectionLabel(state))
                        OutlinedButton(onClick = vm::refresh) { Text("Холболтыг шалгах") }
                    }
                    SetupStep.SMS -> SmsSettings(vm, state)
                    SetupStep.NOTIFICATIONS -> NotificationSettings(vm)
                    SetupStep.COMMANDS -> CommandSetup(vm)
                    SetupStep.DESKTOP -> DesktopSetup(vm)
                    SetupStep.REVIEW -> ReviewSetup(vm, state, skipped)
                }
            }
        }
        if (step in setOf(SetupStep.SMS, SetupStep.NOTIFICATIONS, SetupStep.COMMANDS, SetupStep.DESKTOP)) {
            TextButton(onClick = { vm.continueSetup(skip = true) }) { Text("Алгасах") }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            OutlinedButton(onClick = vm::previousSetupStep, enabled = step != SetupStep.CONNECTION) { Text("Буцах") }
            Button(onClick = { vm.continueSetup(skip = false) }) {
                Text(if (step == SetupStep.REVIEW) "Дуусгах" else "Үргэлжлүүлэх")
            }
        }
    }
}

@Composable
private fun CommandSetup(vm: LifeViewModel) {
    val commands by vm.quickCommands.state.collectAsStateWithLifecycle()
    val access by vm.access.collectAsStateWithLifecycle()
    val running by vm.dashboardRunning.collectAsStateWithLifecycle()
    val revision by vm.configurationRevision.collectAsStateWithLifecycle()
    val dashboard = remember(revision) { vm.prefs.keepListening }
    LifeCard {
        Muted("Самбарын мэдэгдлээс текст оруулж зарлага, тоолуурын заалт болон бүртгэлийн тохиргоог удирдана.")
        ToggleRow("Шуурхай команд", quickCommandLabel(commands, access, running), commands.enabled, vm.quickCommands::setEnabled)
        if (commands.enabled && !dashboard) {
            OutlinedButton(onClick = { vm.setKeepListening(true) }) { Text("Самбарын мэдэгдлийг идэвхжүүлэх") }
        }
        if (commands.enabled && !access.notifications) {
            PermissionAction(vm, Manifest.permission.POST_NOTIFICATIONS, "Мэдэгдэл зөвшөөрөх")
        }
        if (commands.enabled && Build.VERSION.SDK_INT >= 31) {
            ToggleRow("Түгжээтэй дэлгэц дээр харуулах",
                "Команд илгээхдээ утасны түгжээг тайлна.",
                commands.allowLocked, vm.quickCommands::setAllowLocked)
        }
    }
    LifeCard {
        Eyebrow("Командын жишээ")
        Muted("Эдгээр жишээг харахад бүртгэл үүсэхгүй.")
        val available = commands.commands.filter { it.available }
        if (available.isEmpty()) Muted("Серверийн командын жагсаалт хүлээгдэж байна.")
        for (command in available) {
            Text(command.examples.firstOrNull() ?: command.usage, color = lifeColors.text)
            Muted(command.description.ifBlank { command.name })
        }
    }
}

@Composable
private fun DesktopSetup(vm: LifeViewModel) {
    val desktop by vm.desktop.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.refreshDesktop() }
    LifeCard {
        Muted("Унтраах эрхийг компьютер бүрийн Life тохиргоонд идэвхжүүлнэ. Утаснаас унтраахын өмнө баталгаажуулна.")
        Muted(desktopLabel(desktop))
        for (device in desktop.devices) {
            Muted("${device.name} · ${if (device.enabled) "Унтраах эрхтэй" else "Унтраах эрхгүй"}")
        }
        OutlinedButton(enabled = !desktop.busy, onClick = vm::refreshDesktop) { Text("Компьютерийн жагсаалт шинэчлэх") }
    }
}

@Composable
private fun ReviewSetup(vm: LifeViewModel, state: LifeState, skipped: Set<SetupStep>) {
    val access by vm.access.collectAsStateWithLifecycle()
    val commands by vm.quickCommands.state.collectAsStateWithLifecycle()
    val desktop by vm.desktop.state.collectAsStateWithLifecycle()
    val running by vm.dashboardRunning.collectAsStateWithLifecycle()
    val status = relayStatus(vm, state)
    fun label(step: SetupStep, actual: String) = if (step in skipped) "Алгассан · $actual" else actual
    LifeCard {
        Muted("Life холболт · ${connectionLabel(state)}")
        Muted("SMS реле · ${label(SetupStep.SMS, status.label)}")
        Muted("SMS · хүлээн авах ${permissionLabel(access.receiveSms)}, унших ${permissionLabel(access.readSms)}")
        Muted("SMS нууц · ${if (vm.smsSecretSet) "Хадгалсан" else "Тохируулаагүй"}")
        Muted("Android мэдэгдэл · ${label(SetupStep.NOTIFICATIONS, permissionLabel(access.notifications))}")
        Muted("Самбар · ${dashboardLabel(vm.prefs.keepListening, access, running)}")
        Muted("Шуурхай команд · ${label(SetupStep.COMMANDS, quickCommandLabel(commands, access, running))}")
        Muted("Компьютер · ${label(SetupStep.DESKTOP, desktopLabel(desktop))}")
        UpdateStatusText(vm.updates)
    }
}
