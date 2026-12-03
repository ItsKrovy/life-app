package life.android.ui.settings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.PersistableBundle
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import life.android.data.Tone
import life.android.data.formatStamp
import life.android.quickcommand.CommandHistoryEntry
import life.android.quickcommand.QuickCommandState
import life.android.quickcommand.SystemMessage
import life.android.quickcommand.TrackingReminder
import life.android.ui.LifeViewModel
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

private val moduleLabels = mapOf(
    "spend" to "Зарлага",
    "electricity" to "Цахилгаан",
    "subscriptions" to "Төлбөр",
    "savings" to "Хадгаламж",
    "status" to "Төлөв",
    "fasting" to "Мацаг",
    "notes" to "Тэмдэглэл",
    "movies" to "Үзэх жагсаалт",
    "korean" to "Солонгос хэл",
    "finance" to "Санхүү",
    "gaming" to "Тоглоом",
    "ai" to "AI",
    "system" to "Life App",
)
private val severityLabels = mapOf(
    "info" to "Мэдээлэл", "success" to "Амжилттай", "warning" to "Анхааруулга", "critical" to "Яаралтай",
)
private val nativeModules = setOf("spend", "savings")
private val webModules = setOf("electricity", "subscriptions", "notes", "status", "finance", "gaming", "ai")
private val sourceLabels = mapOf(
    "android-notification" to "Android мэдэгдэл", "android-inbox" to "Android Inbox", "web-inbox" to "Вэб Inbox",
)
private val statusLabels = mapOf(
    "pending" to "Хүлээгдэж байна", "sending" to "Илгээж байна", "completed" to "Гүйцэтгэсэн",
    "failed" to "Амжилтгүй", "rejected" to "Татгалзсан",
)

@Composable
fun QuickCommandsScreen(vm: LifeViewModel) {
    val repository = vm.quickCommands
    val state by repository.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var localError by remember { mutableStateOf<String?>(null) }
    LazyColumn(
        Modifier.fillMaxSize().padding(horizontal = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item("heading") {
            ScreenHeading("Шуурхай команд", vm, state)
            SubpageError(localError)
            LifeCard {
                SettingSwitch("Мэдэгдлээс команд оруулах", state.enabled, repository::setEnabled)
                SettingSwitch("Түгжээтэй дэлгэц дээр харуулах", state.allowLocked, repository::setAllowLocked, state.enabled)
                Muted("Команд илгээхийн тулд Android төхөөрөмжийн түгжээг тайлах шаардлагатай байж болно.")
                if (!state.commandAvailable) {
                    Muted(if (state.commands.isEmpty()) "Командын үйлчилгээ одоогоор боломжгүй."
                    else "Энэ сервер дээр зөвхөн командын лавлах ажиллана.")
                }
                TextButton(onClick = { vm.openLifeInbox() }) {
                    Text("Life Inbox · ${state.unreadCount} уншаагүй")
                }
            }
        }
        item("catalog") { Subheading("Командын лавлах") }
        items(state.commands, key = { "command-${it.code}" }) { command ->
            LifeCard {
                Subheading("${command.code} · ${command.name}")
                Muted(if (command.available) "Ашиглах боломжтой" else "Одоогоор боломжгүй")
                if (command.description.isNotBlank()) Text(command.description, color = lifeColors.text)
                if (command.aliases.isNotEmpty()) Muted(command.aliases.joinToString(", "))
                Text(command.usage, color = lifeColors.text, fontFamily = FontFamily.Monospace)
                command.examples.forEach { commandExample -> CopyCommand(commandExample) }
            }
        }
        item("history") {
            Subheading("Командын түүх")
            val pending = state.history.count { it.status == "pending" || it.status == "sending" }
            if (pending > 0) Muted("$pending команд хүлээгдэж байна")
            if (state.history.isEmpty() && !state.refreshing) Muted("Команд бүртгэгдээгүй байна.")
        }
        items(state.history, key = { "history-${it.operationId}" }) { entry ->
            HistoryCard(entry) {
                localError = if (repository.retry(entry.operationId)) null else "Командыг дахин илгээх боломжгүй байна."
            }
        }
        item("end") { TextButton(onClick = { scope.launch { repository.refresh() } }, enabled = !state.refreshing) { Text("Шинэчлэх") } }
    }
}

@Composable
fun LifeInboxScreen(vm: LifeViewModel) {
    val repository = vm.quickCommands
    val state by repository.state.collectAsStateWithLifecycle()
    val target by vm.inboxMessage.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val list = rememberLazyListState()
    var scrolledToTarget by remember(target) { mutableStateOf(false) }
    var actionFeedback by remember { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(target) {
        if (target != null && (state.inboxModule != null || state.inboxSeverity != null)) {
            repository.setInboxFilters(null, null)
        }
    }
    LaunchedEffect(target, state.messages) {
        val index = if (target == null) -1 else state.messages.indexOfFirst { it.id == target }
        if (index >= 0 && !scrolledToTarget) {
            list.scrollToItem(index + 1)
            scrolledToTarget = true
        }
    }
    LazyColumn(
        state = list,
        modifier = Modifier.fillMaxSize().padding(horizontal = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item("heading") {
            ScreenHeading("Life Inbox", vm, state)
            actionFeedback?.let { queued ->
                if (queued) Muted("Бүртгэл асаах үйлдлийг илгээхээр хадгаллаа.")
                else SubpageError("Үйлдлийг илгээхээр хадгалж чадсангүй.")
            }
            if (state.inboxLoaded) Muted("${state.unreadCount} уншаагүй")
            val availableModules = (state.inboxModules + listOfNotNull(state.inboxModule))
                .distinct().associateWith { moduleLabels[it] ?: it }
            SettingFilter("Бүх хэсэг", state.inboxModule, availableModules) { module ->
                scope.launch { repository.setInboxFilters(module, state.inboxSeverity) }
            }
            SettingFilter("Бүх түвшин", state.inboxSeverity, severityLabels) { severity ->
                scope.launch { repository.setInboxFilters(state.inboxModule, severity) }
            }
            if (state.inboxLoaded && !state.refreshing && !state.loadingMore && state.messages.isEmpty()) {
                Muted("Харуулах мэдэгдэл алга.")
            }
        }
        items(state.messages, key = { "message-${it.id}" }) { message ->
            InboxCard(
                message = message,
                highlighted = message.id == target,
                mark = { vm.setInboxMessageRead(message.id, message.readAt == null) },
                enable = { scope.launch { actionFeedback = repository.enableTracking(message.id) } },
                open = { module ->
                    if (message.readAt == null) vm.setInboxMessageRead(message.id, true)
                    openMessageModule(context, vm, module)
                },
            )
        }
        if (state.nextCursor != null) {
            item("more") {
                OutlinedButton(onClick = { scope.launch { repository.loadMoreMessages() } }, enabled = !state.loadingMore) {
                    Text(if (state.loadingMore) "Уншиж байна…" else "Өмнөх мэдэгдлүүд")
                }
            }
        }
        item("preferences") {
            LifeCard {
                Subheading("Мэдэгдлийн тохиргоо")
                SettingSwitch("Чухал мэдэгдлийг харуулах", state.systemNotifications, repository::setSystemNotifications)
                TextButton(onClick = {
                    val intent = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                        .putExtra(Settings.EXTRA_CHANNEL_ID, "life-system-messages")
                    runCatching { context.startActivity(intent) }
                }) { Text("Android мэдэгдлийн тохиргоо") }
            }
        }
        if (state.inboxLoaded) {
            item("reminder") {
                ReminderCard(state.reminder, repository::saveReminder)
            }
        }
    }
}

@Composable
private fun ScreenHeading(title: String, vm: LifeViewModel, state: QuickCommandState) {
    val scope = rememberCoroutineScope()
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TextButton(onClick = { vm.openTab("settings") }) { Text("Тохиргоо") }
        TextButton(onClick = { scope.launch { vm.quickCommands.refresh() } }, enabled = !state.refreshing) {
            Text(if (state.refreshing) "Уншиж байна…" else "Шинэчлэх")
        }
    }
    Text(title, color = lifeColors.text, fontSize = 28.sp, fontWeight = FontWeight.Bold)
    SubpageError(state.error)
}

@Composable
private fun Subheading(title: String) {
    Text(title, color = lifeColors.text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
}

@Composable
private fun SubpageError(error: String?) {
    if (!error.isNullOrBlank()) Text(error, color = lifeColors.bad, fontSize = 14.sp)
}

@Composable
private fun SettingSwitch(title: String, checked: Boolean, change: (Boolean) -> Unit, enabled: Boolean = true) {
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(title, Modifier.weight(1f), color = lifeColors.text)
        Switch(checked, change, Modifier.semantics { contentDescription = title }, enabled = enabled)
    }
}

@Composable
private fun SettingFilter(title: String, selected: String?, options: Map<String, String>, change: (String?) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Column {
        OutlinedButton(onClick = { expanded = true }) { Text(options[selected] ?: title) }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            DropdownMenuItem(text = { Text(title) }, onClick = { expanded = false; change(null) })
            options.forEach { (value, label) ->
                DropdownMenuItem(text = { Text(label) }, onClick = { expanded = false; change(value) })
            }
        }
    }
}

@Composable
private fun ReminderCard(value: TrackingReminder, save: suspend (Boolean, Int) -> Boolean) {
    val scope = rememberCoroutineScope()
    var enabledDraft by rememberSaveable { mutableStateOf<Boolean?>(null) }
    var hoursDraft by rememberSaveable { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    val enabled = enabledDraft ?: value.enabled
    val hours = hoursDraft ?: value.hours.toString()
    val validHours = hours.toIntOrNull()?.takeIf { it in 1..168 }
    val dirty = enabled != value.enabled || hours != value.hours.toString()
    LifeCard {
        Subheading("Бүртгэл унтраалттай үеийн сануулга")
        Muted("Зарлагын бүртгэл сонгосон хугацаанд унтраалттай байвал Life Inbox-д сануулна.")
        SettingSwitch("Сануулах", enabled, { enabledDraft = it }, !saving)
        OutlinedTextField(
            value = hours,
            onValueChange = { if (it.length <= 3 && it.all(Char::isDigit)) hoursDraft = it },
            label = { Text("Хугацаа, цагаар (1–168)") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            enabled = !saving,
            isError = validHours == null,
            singleLine = true,
        )
        Button(enabled = dirty && !saving && validHours != null, onClick = {
            if (validHours == null) return@Button
            saving = true
            scope.launch {
                try {
                    if (save(enabled, validHours)) {
                        enabledDraft = null
                        hoursDraft = null
                    }
                } finally {
                    saving = false
                }
            }
        }) { Text(if (saving) "Хадгалж байна…" else "Хадгалах") }
    }
}

@Composable
private fun HistoryCard(entry: CommandHistoryEntry, retry: () -> Unit) {
    LifeCard {
        if (entry.hasOriginal) CopyCommand(entry.command) else Subheading(entry.command)
        Muted("${statusLabels[entry.status] ?: entry.status} · ${formatStamp(entry.submittedAt)}")
        Muted(listOfNotNull(entry.code, sourceLabels[entry.source] ?: entry.source).joinToString(" · "))
        entry.executedAt?.let { Muted("Гүйцэтгэсэн ${formatStamp(it)}") }
        entry.message?.let { Text(it, color = lifeColors.text) }
        Muted(entry.operationId)
        if (entry.retryable) OutlinedButton(onClick = retry) { Text("Дахин илгээх") }
    }
}

@Composable
private fun InboxCard(
    message: SystemMessage,
    highlighted: Boolean,
    mark: () -> Unit,
    enable: () -> Unit,
    open: (String) -> Unit,
) {
    LifeCard(tone = if (highlighted) Tone.Accent else Tone.Default) {
        Subheading(message.title)
        val details = listOfNotNull(
            if (message.readAt == null) "Шинэ" else null,
            severityLabels[message.severity],
            moduleLabels[message.module] ?: message.module,
            formatStamp(message.createdAt),
        )
        Muted(details.joinToString(" · "))
        Text(message.body, Modifier.padding(vertical = 6.dp), color = lifeColors.text)
        message.source?.let { Muted(sourceLabels[it] ?: it) }
        message.actions.forEach { action ->
            when (action.id) {
                "enable-tracking" -> OutlinedButton(onClick = enable) { Text(action.label) }
                "open-module" -> action.module?.let { module ->
                    if (module in nativeModules || module in webModules) {
                        OutlinedButton(onClick = { open(module) }) { Text(action.label) }
                    }
                }
            }
        }
        TextButton(onClick = mark) { Text(if (message.readAt == null) "Уншсанаар тэмдэглэх" else "Уншаагүй болгох") }
    }
}

private fun openMessageModule(context: Context, vm: LifeViewModel, module: String) {
    when (module) {
        in nativeModules -> vm.openTab(module)
        in webModules -> {
            val base = vm.prefs.baseUrl.toUri()
            if (base.scheme != "https" || base.host.isNullOrEmpty()) return
            val intent = Intent(Intent.ACTION_VIEW, base.buildUpon().appendPath(module).build())
            runCatching { context.startActivity(intent) }
        }
    }
}

@Composable
private fun CopyCommand(command: String) {
    val context = LocalContext.current
    var copied by remember(command) { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(command, Modifier.weight(1f), color = lifeColors.text, fontFamily = FontFamily.Monospace)
        TextButton(onClick = {
            val clip = ClipData.newPlainText("Life", command)
            clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
            context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
            copied = true
        }) { Text(if (copied) "Хуулсан" else "Хуулах") }
    }
}
