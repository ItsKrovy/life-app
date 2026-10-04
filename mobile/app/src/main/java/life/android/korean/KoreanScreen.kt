package life.android.korean

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.CalendarContract
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import life.android.ui.LifeViewModel
import life.android.ui.components.Eyebrow
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val sections = listOf("daily", "weekly", "playground", "history", "settings")
val koreanModels = listOf("gpt-6-luna" to "GPT-6 Luna", "gpt-6-sol" to "GPT-6 Sol", "gpt-6-astra" to "GPT-6 Astra")
private fun title(value: String) = value.replace('_', ' ').replaceFirstChar { it.uppercase() }
private fun whenText(value: String, zone: String) = runCatching { Instant.parse(value).atZone(ZoneId.of(zone)).format(DateTimeFormatter.ofPattern("MMM d, HH:mm")) }.getOrDefault(value)

@Composable fun KoreanScreen(vm: LifeViewModel) {
    val state by vm.korean.state.collectAsStateWithLifecycle()
    val section by vm.koreanSection.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current
    var confirmation by remember { mutableStateOf<String?>(null) }
    var hints by remember { mutableStateOf(setOf<String>()) }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { vm.refreshKorean() }
    val export = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) runCatching { context.contentResolver.openOutputStream(uri)?.bufferedWriter()?.use { it.write(state.export.orEmpty()) } }
        vm.korean.clearExport()
    }
    LaunchedEffect(state.export) { if (state.export != null) export.launch("life-korean-history.json") }
    LaunchedEffect(section) { vm.korean.chooseActivity(); hints = emptySet() }
    LaunchedEffect(lifecycle, section) {
        lifecycle.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            vm.refreshKorean()
            var polls = 0; var lastJob: String? = null
            while (true) {
                delay(minOf(15000L, 3500L + polls * 1000))
                val job = vm.korean.state.value.activity?.job
                if (job?.id != lastJob) { polls = 0; lastJob = job?.id }
                if (vm.korean.state.value.activity?.pending == true && polls < 30) { vm.korean.poll(); polls++ }
            }
        }
    }
    val d = state.dashboard; val a = state.activity; val locked = state.busy || a?.readOnly == true || a?.pending == true || state.conflict
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        item { Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Column { Eyebrow("YOUR LEARNING SPACE"); Text("A little Korean, every day.", color = lifeColors.text, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleLarge) }
        } }
        item { Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            sections.forEach { FilterChip(selected = section == it, onClick = { vm.openKorean(it) }, label = { Text(title(it)) }) }
        } }
        item { OutlinedButton(onClick = vm::refreshKorean, enabled = !state.busy) { Text(if (state.busy) "Syncing…" else "Refresh learning") } }
        state.error?.let { error -> item { LifeCard { Text(error, color = lifeColors.bad); Muted("Saved work is preserved. Refresh to reconcile before retrying.") } } }
        if (d == null) item { Muted(if (state.busy) "Loading your saved learning space…" else "Connect to the learning backend to begin. Local drafts never replace official progress.") }
        if (d != null) {
            item { LifeCard { Eyebrow("YOUR PROGRESS"); Text("${d.completedLessons} lessons · ${d.introducedCount} introduced words", color = lifeColors.text); Muted("${d.settings.timezone} · Future model: ${koreanModels.find { it.first == d.settings.model }?.second}"); Muted("${d.usage} / ${d.budget} tokens today (UTC). API billing is separate from ChatGPT.") } }
            if (section in listOf("daily", "weekly") && a == null) item {
                LifeCard {
                    Text(if (section == "daily") "Three words. Three exercises." else "This week's check-in", color = lifeColors.text, fontWeight = FontWeight.SemiBold)
                    Muted(if (section == "daily") "Start or resume today's saved lesson." else "Only completed lessons from this week enter your frozen exam scope. Opens ${whenText(d.weeklyOpensAt, d.settings.timezone)}.")
                    val current = if (section == "daily") d.daily else d.weekly
                    if (current?.status == "locked") Muted("This period remains locked after deletion. Use Playground.")
                    else Button(enabled = !state.busy && (section != "weekly" || d.weeklyAvailable), onClick = { vm.koreanAction(KoreanOperation("start", kind = section, key = vm.korean.requestKey())) }) { Text("Start ${if (section == "daily") "lesson" else "exam"}") }
                }
            }
            if (section == "playground" && a == null) {
                item { LifeCard { Text("Covered-material quiz", color = lifeColors.text, fontWeight = FontWeight.SemiBold); Muted("A short session using words you already know. Practice does not change official grades."); Button(enabled = !state.busy, onClick = { vm.koreanAction(KoreanOperation("start", kind = "quiz", key = vm.korean.requestKey())) }) { Text("Start quiz") } } }
                item { LifeCard { Text("Review saved errors", color = lifeColors.text, fontWeight = FontWeight.SemiBold); Muted("Focus on material from responses that needed correction."); Button(enabled = !state.busy, onClick = { vm.koreanAction(KoreanOperation("start", kind = "review", key = vm.korean.requestKey())) }) { Text("Start review") } } }
            }
            if (section == "history") {
                if (state.history.isEmpty()) item { Muted("Start a Daily lesson to begin your history. Unfinished activities are saved too.") }
                items(state.history, key = { "history:" + it.id }) { h -> LifeCard(onClick = { vm.koreanAction(KoreanOperation("activity", activityId = h.id)) }) { Text("${title(h.kind)} · ${h.periodKey}", color = lifeColors.text); Muted("${title(h.status)} ${h.grade.orEmpty()}") } }
            }
            if (a != null && section != "settings") {
                item { LifeCard {
                    Text("${title(a.kind)} · ${a.periodKey}", color = lifeColors.text, fontWeight = FontWeight.SemiBold)
                    Muted("${title(a.status)}${if (a.readOnly) " · Read only" else ""} · ${a.model}")
                    Muted("Deadline ${whenText(a.expiresAt, a.timezone)} (${a.timezone}). ${a.note}", maxLines = 10)
                    if (a.sealedAt != null && a.status != "completed") Text("Submitted — grading pending. Your answers are saved and sealed.", color = lifeColors.text)
                    a.job?.let { job ->
                        Muted(job.error ?: "Tutor is working. You can leave and resume this saved activity.", maxLines = 8)
                        if (job.status in listOf("failed", "blocked", "unknown")) {
                            OutlinedButton(enabled = !state.busy && job.status != "unknown", onClick = { vm.koreanAction(KoreanOperation("retry", activityId = a.id)) }) { Text("Retry saved operation") }
                            if (job.status != "unknown") { Muted("Explicit model override (may change cost):"); koreanModels.forEach { (id, name) -> OutlinedButton(enabled = !state.busy, onClick = { vm.koreanAction(KoreanOperation("retry", activityId = a.id, model = id)) }) { Text(name) } } }
                        }
                    }
                } }
                items(a.words, key = { it.id }) { w -> LifeCard { Text(w.hangul, color = lifeColors.text, style = MaterialTheme.typography.headlineMedium); if (d.settings.romanization) Muted(w.romanization); Text(w.meaning, color = lifeColors.text); Muted(w.explanation, maxLines = 8); Text(w.example, color = lifeColors.text); Muted(w.translation) } }
                if (a.concepts.isNotEmpty()) item { LifeCard { Eyebrow("BEFORE YOU PRACTICE"); a.concepts.forEach { c -> Text(c.title, color = lifeColors.text, fontWeight = FontWeight.SemiBold); Muted(c.explanation, maxLines = 12); Spacer(Modifier.height(8.dp)) } } }
                if (state.conflict) item { LifeCard { Text("A newer server draft exists. Choose which copy to keep.", color = lifeColors.warn); OutlinedButton(onClick = { vm.korean.resolve(false) }) { Text("Use server draft") }; OutlinedButton(onClick = { vm.korean.resolve(true) }) { Text("Keep local draft, then save") } } }
                items(a.questions, key = { a.id + it.id }) { q ->
                    val feedback = a.feedback.find { it.questionId == q.id }
                    LifeCard {
                        Eyebrow("${q.id} · ${q.type} · ${q.maxPoints} points"); Text(q.prompt, color = lifeColors.text)
                        OutlinedTextField(value = state.answers[q.id].orEmpty(), onValueChange = { vm.korean.edit(q.id, it) }, enabled = !locked, label = { Text("Your response") }, modifier = Modifier.fillMaxWidth())
                        if (!a.readOnly && a.kind != "weekly") {
                            Button(enabled = !locked && !state.answers[q.id].isNullOrBlank(), onClick = { vm.koreanAction(KoreanOperation("answer", activityId = a.id, revision = a.revision, questionId = q.id, answer = state.answers[q.id], key = vm.korean.requestKey()), true) }) { Text("Submit answer") }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                TextButton(enabled = !locked, onClick = { hints = hints + q.id }) { Text("Hint") }
                                TextButton(enabled = !locked, onClick = { vm.koreanAction(KoreanOperation("reveal", activityId = a.id, revision = a.revision, questionId = q.id), true) }) { Text("Reveal (assisted)") }
                            }
                        }
                        if (q.id in hints) Muted(q.hint, maxLines = 8)
                        a.revealed[q.id]?.let { solution ->
                            Text("Solution: $solution", color = lifeColors.text)
                            if (feedback == null && !a.readOnly) OutlinedButton(enabled = !locked, onClick = { vm.koreanAction(KoreanOperation("answer", activityId = a.id, revision = a.revision, questionId = q.id, answer = solution, key = vm.korean.requestKey()), true) }) { Text("Acknowledge solution") }
                        }
                        feedback?.let { f ->
                            Text("${f.points} / ${f.maxPoints} · ${if (f.assisted) "Assisted" else if (f.independentCorrect) "Independently correct" else "Unassisted response"}", color = lifeColors.accent)
                            Muted("Submitted: ${f.response}", maxLines = 8); Text(f.corrected, color = lifeColors.text)
                            Muted(f.explanation, maxLines = 12); Muted("Next: ${f.suggestion}", maxLines = 8)
                            if (f.flawed) Muted("Question flagged as ambiguous; full credit awarded.")
                        }
                    }
                }
                if (a.questions.isNotEmpty() && !a.readOnly) item { LifeCard {
                    Muted(state.saved)
                    OutlinedButton(enabled = !locked, onClick = { vm.koreanAction(KoreanOperation("draft", activityId = a.id, revision = a.revision, answers = state.answers)) }) { Text("Save draft to server") }
                    if (a.kind == "weekly") Button(enabled = !locked, onClick = { confirmation = "seal" }) { Text("Submit final exam") }
                    else Button(enabled = !locked && a.feedback.size == a.questions.size, onClick = { vm.koreanAction(KoreanOperation("finish", activityId = a.id, revision = a.revision), true) }) { Text("Finish ${if (a.kind == "daily") "lesson" else "practice"}") }
                } }
                if (a.grade != null) item { LifeCard { Eyebrow("A LEARNING INDICATOR"); Text("${a.grade} · ${String.format("%.1f", a.percentage)}%", color = lifeColors.text, style = MaterialTheme.typography.headlineMedium); Muted("${a.points} / ${a.maximumPoints} points"); Text("Strengths: ${a.strengths}", color = lifeColors.text); Muted("To review: ${a.mistakes}", maxLines = 10); Muted("Next week: ${a.reviewPlan}", maxLines = 12) } }
                if (a.status == "completed") item { Muted("Saved and locked. Review any time; continue practicing in Playground.") }
                if (section == "playground") item { OutlinedButton(onClick = vm.korean::chooseActivity) { Text("Choose another activity") } }
            }
            if (section == "settings") item { LearningSettings(d, state.busy,
                save = { vm.koreanAction(KoreanOperation("settings", settings = it)) },
                importWords = { vm.koreanAction(KoreanOperation("import", materialIds = it, confirm = true)) },
                export = { vm.koreanAction(KoreanOperation("export")) }, delete = { confirmation = "delete" }) }
            item { LifeCard {
                Eyebrow("REMINDERS")
                Muted(if (d.settings.reminders) vm.koreanReminders.status() else "Reminders are off. Enable them in Korean Settings.", maxLines = 6)
                Muted("Daily: ${whenText(d.nextDailyReminder, d.settings.timezone)}. Weekly: ${whenText(d.nextWeeklyReminder, d.settings.timezone)}. (${d.settings.timezone})")
                Muted("Only this phone schedules notifications. Another client's completion may be stale while offline.", maxLines = 6)
                if (Build.VERSION.SDK_INT >= 33 && !vm.koreanReminders.enabled()) OutlinedButton(onClick = { permission.launch(Manifest.permission.POST_NOTIFICATIONS) }) { Text("Allow notifications") }
                if (Build.VERSION.SDK_INT >= 31 && !vm.koreanReminders.exactAllowed()) OutlinedButton(onClick = { runCatching { context.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}"))) } }) { Text("Allow Alarms & reminders") }
                for (kind in listOf("daily", "weekly")) TextButton(onClick = {
                    val at = Instant.parse(if (kind == "daily") d.nextDailyReminder else d.nextWeeklyReminder).toEpochMilli()
                    runCatching { context.startActivity(Intent(Intent.ACTION_INSERT).setData(CalendarContract.Events.CONTENT_URI).putExtra(CalendarContract.Events.TITLE, "Korean ${if (kind == "daily") "lesson" else "exam"}").putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, at).putExtra(CalendarContract.EXTRA_EVENT_END_TIME, at + 1800000).putExtra(CalendarContract.Events.DESCRIPTION, "Open Life Korean. Check availability online.")) }
                }) { Text("Add next $kind reminder to calendar") }
            } }
        }
    }
    confirmation?.let { action -> AlertDialog(onDismissRequest = { if (!state.busy) confirmation = null }, title = { Text(if (action == "seal") "Submit final answers?" else "Delete learning data?") },
        text = { Text(if (action == "seal") "Answers will be saved and sealed. Grading can retry, but answers cannot change." else "Removes Korean history, drafts, progress and jobs. Minimal attempt locks and usage records remain until deadlines. Provider/database backup retention applies. Finance and status data are unaffected.") },
        dismissButton = { TextButton(enabled = !state.busy, onClick = { confirmation = null }) { Text("Cancel") } },
        confirmButton = { TextButton(enabled = !state.busy, onClick = {
            vm.koreanAction(if (action == "delete") KoreanOperation("delete", confirm = true) else KoreanOperation("seal", activityId = a!!.id, revision = a.revision, key = vm.korean.requestKey(), confirm = true), action == "seal"); confirmation = null
        }) { Text("Confirm") } }) }
}

@Composable private fun LearningSettings(d: KoreanDashboard, busy: Boolean, save: (KoreanSettings) -> Unit, importWords: (List<String>) -> Unit, export: () -> Unit, delete: () -> Unit) {
    var s by remember(d.settings) { mutableStateOf(d.settings.copy(timezone = d.settings.pendingTimezone ?: d.settings.timezone, openingDay = d.settings.pendingOpeningDay ?: d.settings.openingDay)) }
    var words by remember { mutableStateOf(setOf<String>()) }
    LifeCard {
        Text("Learning settings", color = lifeColors.text, fontWeight = FontWeight.SemiBold)
        OutlinedTextField(value = s.timezone, onValueChange = { s = s.copy(timezone = it) }, label = { Text("IANA timezone") }, modifier = Modifier.fillMaxWidth())
        TextButton(onClick = { s = s.copy(timezone = ZoneId.systemDefault().id) }) { Text("Use this device's timezone") }
        Muted("Future model (API access required):")
        koreanModels.forEach { (id, name) -> Row { RadioButton(selected = s.model == id, onClick = { s = s.copy(model = id) }); Text(name, color = lifeColors.text, modifier = Modifier.padding(top = 12.dp)) } }
        OutlinedTextField(value = s.openingDay.toString(), onValueChange = { s = s.copy(openingDay = it.toIntOrNull() ?: 0) }, label = { Text("Exam opens (1 Monday … 7 Sunday)") }, modifier = Modifier.fillMaxWidth())
        for ((name, value) in listOf("Daily reminder" to s.dailyTime, "Weekly reminder" to s.weeklyTime, "Quiet hours begin" to s.quietStart, "Quiet hours end" to s.quietEnd)) OutlinedTextField(value = value, onValueChange = { next -> s = when (name) { "Daily reminder" -> s.copy(dailyTime = next); "Weekly reminder" -> s.copy(weeklyTime = next); "Quiet hours begin" -> s.copy(quietStart = next); else -> s.copy(quietEnd = next) } }, label = { Text("$name (HH:mm)") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(value = s.dailyTokenBudget.toString(), onValueChange = { s = s.copy(dailyTokenBudget = it.toIntOrNull() ?: 0) }, label = { Text("Daily token budget (UTC)") }, modifier = Modifier.fillMaxWidth())
        Row { Switch(checked = s.reminders, onCheckedChange = { s = s.copy(reminders = it) }); Text("Enable Android reminders", color = lifeColors.text, modifier = Modifier.padding(12.dp)) }
        Row { Switch(checked = s.romanization, onCheckedChange = { s = s.copy(romanization = it) }); Text("Optional romanization", color = lifeColors.text, modifier = Modifier.padding(12.dp)) }
        Muted("Timezone and opening-day edits take effect next Monday midnight in the current learning timezone. Saved deadlines remain fixed. Large backward timezone shifts can defer the next official attempt.", maxLines = 10)
        d.settings.timezoneEffectiveAt?.let { Muted("Pending timezone ${d.settings.pendingTimezone} from $it.") }
        d.settings.openingEffectiveAt?.let { Muted("Opening-day change from $it.") }
        Button(enabled = !busy, onClick = { save(s) }) { Text("Save learning settings") }
        HorizontalDivider()
        Text("Already learned elsewhere?", color = lifeColors.text)
        Muted("Reviewed imports unlock practice. Official exams include them only after completed Daily coverage.", maxLines = 6)
        Column(Modifier.heightIn(max = 200.dp).verticalScroll(androidx.compose.foundation.rememberScrollState())) {
            d.catalog.forEach { w -> Row { Checkbox(checked = w.id in words, onCheckedChange = { words = if (it) words + w.id else words - w.id }); Text("${w.hangul} · ${w.meaning}", color = lifeColors.text, modifier = Modifier.padding(top = 12.dp)) } }
        }
        OutlinedButton(enabled = !busy && words.isNotEmpty(), onClick = { importWords(words.toList()) }) { Text("Confirm reviewed imports") }
        HorizontalDivider()
        Muted("The tutor receives relevant questions, taught material and your answers. Private rubrics stay on the backend. OpenAI background responses are stored for recovery. Provider and database backup retention apply.", maxLines = 12)
        OutlinedButton(enabled = !busy, onClick = export) { Text("Export learning history") }
        TextButton(enabled = !busy, onClick = delete) { Text("Delete Korean learning data", color = lifeColors.bad) }
    }
}
