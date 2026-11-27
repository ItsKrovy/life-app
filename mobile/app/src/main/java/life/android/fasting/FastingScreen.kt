package life.android.fasting

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.serialization.json.*
import life.android.data.LifeJson
import life.android.ui.LifeViewModel
import life.android.ui.components.Eyebrow
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

private fun localTime(at: Long) =
    LocalDateTime.ofInstant(Instant.ofEpochMilli(at), ZoneId.systemDefault())
        .format(DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss"))

private fun parseTime(text: String) =
    LocalDateTime.parse(text).atZone(ZoneId.systemDefault()).toInstant()

@Composable
private fun FastingText(text: String, size: Int = 16) {
    Text(text, color = lifeColors.text, fontSize = size.sp)
}

@Composable
private fun Action(label: String, enabled: Boolean = true, click: () -> Unit) {
    Button(
        onClick = click,
        enabled = enabled,
        colors = ButtonDefaults.buttonColors(containerColor = lifeColors.accentStrong),
        modifier = Modifier.heightIn(min = 48.dp),
    ) {
        Text(label)
    }
}

@Composable
private fun GuideCard(card: FastingCard, catalog: FastingCatalog) {
    val uri = LocalUriHandler.current
    var sources by rememberSaveable(card.id) { mutableStateOf(false) }
    LifeCard {
        Eyebrow(
            when (card.kind) {
                "fact" -> "THE SCIENCE"
                "safety" -> "CARE GUIDANCE"
                else -> "GOOD TO KNOW"
            }
        )
        card.timeRangeLabel?.let { Muted(it) }
        FastingText(card.title, 22)
        FastingText(card.body)
        card.highlights.forEach { FastingText("• $it", 14) }
        if (card.evidenceRows.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Eyebrow("АУТОФАГИ: ИТГЭЛГИЙН СҮНЭЛГЭЛ")
            card.evidenceRows.forEach { row ->
                FastingText(row.duration, 14)
                Muted(row.evidence)
            }
        }
        Spacer(Modifier.height(8.dp))
        Eyebrow("ХИЙЖ ҮЗЭХ ЗҮЙЛ")
        Muted(card.tryThis)
        Spacer(Modifier.height(8.dp))
        Eyebrow("Та мэдсэн үү?")
        Muted(card.fact)
        TextButton(onClick = { sources = !sources }) {
            Text(if (sources) "Эх сурвалжийг нуух" else "Эх сурвалж болон орчин нөхцөл", color = lifeColors.accent)
        }
        if (sources) {
            Muted(
                "${card.evidenceNote} Редакцийн шалгалт ${card.reviewedOn} · v${card.contentVersion}."
            )
            card.sourceIds.forEach { id ->
                catalog.sources
                    .firstOrNull { it.id == id }
                    ?.let { source ->
                        Muted(source.institution + (source.publishedOn?.let { " · $it" } ?: ""))
                        TextButton(onClick = { uri.openUri(source.url) }) {
                            Text(source.title, color = lifeColors.accent)
                        }
                    }
            }
        }
    }
}

@Composable
private fun HistoryCalendar(sessions: List<FastingSession>) {
    var monthText by rememberSaveable {
        mutableStateOf(
            (sessions.firstOrNull()?.startDate() ?: java.time.LocalDate.now().toString()).take(7)
        )
    }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    val month = java.time.YearMonth.parse(monthText)
    val totals =
        sessions.groupBy { it.startDate() }.mapValues { (_, rows) -> rows.sumOf { it.elapsed(0) } }
    LifeCard {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            TextButton(
                onClick = {
                    monthText = month.minusMonths(1).toString()
                    selected = null
                }
            ) {
                Text("Өмнөх")
            }
            FastingText(month.toString())
            TextButton(
                onClick = {
                    monthText = month.plusMonths(1).toString()
                    selected = null
                }
            ) {
                Text("Дараах")
            }
        }
        Row(Modifier.fillMaxWidth()) {
            listOf("M", "T", "W", "T", "F", "S", "S").forEach { day ->
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { Muted(day) }
            }
        }
        val offset = month.atDay(1).dayOfWeek.value - 1
        val cells = (0 until offset).map { 0 } + (1..month.lengthOfMonth()).toList()
        cells.chunked(7).forEach { week ->
            Row(Modifier.fillMaxWidth()) {
                for (i in 0..6) {
                    val day = week.getOrNull(i) ?: 0
                    Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                        if (day > 0) {
                            val date = month.atDay(day).toString()
                            TextButton(
                                onClick = { selected = date },
                                contentPadding = PaddingValues(0.dp),
                                modifier = Modifier.heightIn(min = 48.dp),
                            ) {
                                Text(
                                    "$day${if(totals.containsKey(date)) "•" else ""}",
                                    color =
                                        if (totals.containsKey(date)) lifeColors.accent
                                        else lifeColors.text,
                                )
                            }
                        }
                    }
                }
            }
        }
        selected?.let { date ->
            Muted(
                "$date · ${totals[date]?.let { fastingDuration(it)+" recorded" } ?: "No recorded sessions"}"
            )
        }
    }
}

@Composable
fun FastingScreen(vm: LifeViewModel) {
    val state by vm.fasting.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val catalog = remember {
        LifeJson.decodeFromString(
            FastingCatalog.serializer(),
            context.assets.open("catalog.json").bufferedReader().use { it.readText() },
        )
    }
    val owner = LocalLifecycleOwner.current
    var now by remember { mutableLongStateOf(vm.fasting.now()) }
    LaunchedEffect(owner) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            vm.ensureFastingLoaded()
            while (true) {
                now = vm.fasting.now()
                delay(1000)
            }
        }
    }
    var tab by rememberSaveable { mutableStateOf("Таны мацаг") }
    var preview by rememberSaveable { mutableStateOf<String?>(null) }
    var modal by rememberSaveable { mutableStateOf<String?>(null) }
    var editingId by rememberSaveable { mutableStateOf<String?>(null) }
    var undo by rememberSaveable { mutableStateOf<String?>(null) }
    val active = state.data.active()
    val latest =
        state.data.sessions
            .filter { it.endedAt != null && it.deletedAt == null }
            .maxByOrNull { it.startedAt }
    val editing = state.data.sessions.firstOrNull { it.id == editingId } ?: active
    val current = catalog.current(active?.elapsed(now) ?: 0)
    val unwell = active?.checkIns?.maxByOrNull { Instant.parse(it.at) }?.mood == "I don't feel well"
    val companion = if (unwell) catalog.cards.first { it.id == "unwell" } else current
    fun operation(action: String, id: String? = null, extra: JsonObjectBuilder.() -> Unit = {}) {
        vm.fastingAction(
            buildJsonObject {
                put("action", action)
                if (id != null) put("id", id)
                extra()
            }
        )
    }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Eyebrow("МАЦГИЙН БҮРТГЭЛ")
        FastingText("Мацаг", 32)
        Muted("Таны цаг хугацаа. Таны хурд.")
        Row(
            Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            listOf("Таны мацаг", "Түүх", "Суралцах", "Тохиргоо").forEach { name ->
                FilterChip(selected = tab == name, onClick = { tab = name }, label = { Text(name) })
            }
        }
        if (state.error != null || state.pending || state.busy)
            LifeCard {
                Muted(
                    state.error
                        ?: if (state.pending)
                            "Синхронизацийг хүлээгээд байна · бүртгэгдсэн цаг хугацаа энэ төхөөрөмж дээр хэвээр байна."
                        else "Синхронизац…"
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = vm::refreshFasting, enabled = !state.busy) {
                        Text("Синк дахин хийх")
                    }
                }
                if (state.conflict) {
                    Muted(
                        "Алсын зайн өөрчлөлт нь таны хадгалагдсан төсөлтэй зөрчилдөж байна. Санахын тулд үүлэн хуулбарыг ачаалах. Таны бүртгүүлсэн төгсгөл нь тусдаа хэвээр байна."
                    )
                    vm.fasting.draftDescriptions().forEach { Muted(it) }
                    state.remote
                        ?.sessions
                        ?.filter { it.deletedAt == null }
                        ?.takeLast(3)
                        ?.forEach { s ->
                            Muted(
                                "Сүлдний дээд амжилт: ${s.startedAt} · зорилго ${fastingPlanLabel(s.plannedDurationSeconds)} · төгсгөл ${s.endedAt ?: "not recorded"}${if(s.note.isNotBlank()) " · ${s.note}" else ""}"
                            )
                        }
                    TextButton(onClick = vm::fastingKeepDraft) {
                        Text("Миний өөрчлөлтүүдийг үүлэн хуулбарт дагаж мөрдөх")
                    }
                    TextButton(onClick = vm::fastingCloud) { Text("Үүлэн хуулбар ашиглах") }
                }
            }
        if (vm.fasting.clockUncertain())
            Muted(
                "Таны төхөөрөмжийн цаг өөрчлөгдсөн. Уурхайн мэдээлэлд найдахын өмнө өнгөрсөн цагийг баталгаажуулахын тулд дахин холбоорой."
            )
        if (state.recordedEnd != null && active != null && !state.pending)
            LifeCard {
                Muted(
                    "Таны бичүүлсэн төгсгөл одоо ч бэлэн байна. Одоогийн үүлдрийн хувилбарыг шалгасны дараа энэ сеансанд хэрэглэнэ үү."
                )
                TextButton(onClick = vm::fastingRecordedEnd) { Text("Миний бичүүлсэн төгсгөлөө хэрэглэнэ") }
            }
        if (unwell && active != null)
            LifeCard {
                Muted(catalog.cards.first { it.id == "unwell" }.tryThis)
                Action("Одоо дуусгах") {
                    operation("end", active.id) {
                        put("endedAt", Instant.ofEpochMilli(now).toString())
                    }
                }
            }
        if (tab == "Your fast" && active == null && latest != null)
            LifeCard {
                Eyebrow("СҮҮЛИЙН МАЦАГ")
                FastingText("Шуурхай бичлэг", 22)
                FastingText(fastingDuration(latest.elapsed(now)), 28)
                Muted("${fastingPlanLabel(latest.plannedDurationSeconds)} · ${latest.startDate()}")
                if (latest.note.isNotBlank()) FastingText(latest.note)
                Action("Өөр нэг сеансыг төлөвлө") {
                    editingId = null
                    modal = "start"
                }
            }
        when (tab) {
            "Your fast" -> {
                LifeCard {
                    Box(
                        Modifier.fillMaxWidth().heightIn(min = 300.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        val accent = lifeColors.accent
                        val dim = lifeColors.accentDim
                        Canvas(Modifier.size(280.dp)) {
                            drawArc(
                                dim,
                                -90f,
                                360f,
                                false,
                                style = Stroke(5.dp.toPx(), cap = StrokeCap.Round),
                            )
                            drawArc(
                                accent,
                                -90f,
                                360f *
                                    (active?.let {
                                            it.plannedDurationSeconds?.let { duration ->
                                                it.elapsed(now).toFloat() / duration
                                            } ?: 0f
                                        } ?: 0f)
                                        .coerceIn(0f, 1f),
                                false,
                                style = Stroke(5.dp.toPx(), cap = StrokeCap.Round),
                            )
                        }
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Eyebrow(if (active == null) "МАЦАГ ЭХЛҮҮЛЭХ" else "ӨНГӨРСӨН ХУГАЦАА")
                            Text(
                                active?.let { fastingDuration(it.elapsed(now)) } ?: "Таны хурд",
                                color = lifeColors.text,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 34.sp,
                            )
                            if (active != null)
                                Muted(
                                    if (active.plannedDurationSeconds == null)
                                        "Марафон · хугацаагүй"
                                    else if (active.elapsed(now) >= active.plannedDurationSeconds)
                                        "Зорилготой цаг хүрсэн"
                                    else
                                        "${fastingDuration(active.plannedDurationSeconds-active.elapsed(now))} үлдсэн"
                                )
                        }
                    }
                    if (active == null) {
                        Action(
                            "Уурхайгаа төлөвлөөрэй",
                            enabled = state.loaded && !state.pending && !state.conflict,
                        ) {
                            editingId = null
                            modal = "start"
                        }
                        Muted("Галзуу байхгүй. Галзуу байхгүй. Та хүссэн үедээ дуусгаж болно.")
                    } else {
                        Muted(
                            "Started ${localTime(Instant.parse(active.startedAt).toEpochMilli())}\n${active.plannedEnd()?.let { "Chosen finish ${localTime(it)}" } ?: "Marathon · no fixed end time"} · ${ZoneId.systemDefault().id}"
                        )
                        if (
                            active.plannedDurationSeconds != null &&
                                active.elapsed(now) >= active.plannedDurationSeconds
                        )
                            Muted(
                                "Зорилгосон хугацаа өнгөрчээ: ${fastingDuration(active.elapsed(now)-active.plannedDurationSeconds)}. Үнэн төгсгөлөө бичээрэй."
                            )
                        Action("Мацаг дуусгах") {
                            editingId = null
                            modal = "end"
                        }
                        Row(Modifier.horizontalScroll(rememberScrollState())) {
                            TextButton(
                                onClick = {
                                    editingId = null
                                    modal = "check"
                                }
                            ) {
                                Text("Бүртгэл хийх")
                            }
                            TextButton(
                                onClick = {
                                    editingId = null
                                    modal = "edit"
                                }
                            ) {
                                Text("Засварлах төлөвлөгөө")
                            }
                            TextButton(
                                onClick = {
                                    editingId = null
                                    modal = "note"
                                }
                            ) {
                                Text("Тэмдэглэл")
                            }
                            TextButton(
                                onClick = {
                                    operation("update", active.id) {
                                        put("remindersMuted", !active.remindersMuted)
                                    }
                                }
                            ) {
                                Text(if (active.remindersMuted) "Санамсаргүй болгох" else "Санамсаргүй")
                            }
                        }
                    }
                }
                GuideCard(catalog.cards.first { it.id == (preview ?: companion.id) }, catalog)
                if (preview != null)
                    TextButton(onClick = { preview = null }) { Text("Одоогийн удирдамж руу буцах") }
                Muted(
                    "Өндөр хоолны шинжлэх ухааныг нэг дор нэг сэдвээр судална уу. Хяналтын цэгний цаг нь ойролцоогоор унших заавар; таны биеийн цаг хугацаа өөр өөр байдаг."
                )
                LifeCard {
                    FastingText("Замын дагуу", 22)
                    catalog.timeline().forEach { card ->
                        TextButton(onClick = { preview = card.id }) {
                            Text(
                                "${card.timeRangeLabel ?: "${card.deliveryCheckpointMinutes/60} цаг"} · ${card.title}${if(card.id==current.id) " · Одоо унших" else ""}",
                                color = lifeColors.accent,
                            )
                        }
                    }
                    if (active != null)
                        Muted(
                            "Таны сонгосон зорилго: ${fastingPlanLabel(active.plannedDurationSeconds)} · унших хяналтын цэгээс хараат бус."
                        )
                }
                GuideCard(catalog.cards.first { it.id == "duration" }, catalog)
            }
            "History" -> {
                var calendar by rememberSaveable { mutableStateOf(false) }
                FastingText("Таны бүртгүүлсэн цаг", 24)
                Row {
                    FilterChip(!calendar, { calendar = false }, label = { Text("Жагсаалт") })
                    Spacer(Modifier.width(8.dp))
                    FilterChip(calendar, { calendar = true }, label = { Text("Цаг хугацаа") })
                }
                Muted("Анхны цагийн бүс дэх эхлэх өдрийн дагуу бүлэглэглэгдсэн. Шударга бүртгэл бүр чухал.")
                if (undo != null)
                    TextButton(
                        onClick = {
                            operation("restore", undo)
                            undo = null
                        }
                    ) {
                        Text("Санахыг буцаах")
                    }
                val sessions =
                    state.data.sessions
                        .filter { it.endedAt != null && it.deletedAt == null }
                        .sortedByDescending { it.startedAt }
                if (calendar && sessions.isNotEmpty()) HistoryCalendar(sessions)
                if (sessions.isEmpty())
                    LifeCard {
                        FastingText("Шинэ хуудас", 22)
                        Muted("Танай түүхийг энд харахын тулд төгсгөлөө бичээрэй.")
                    }
                sessions.forEach { s ->
                    LifeCard {
                        Eyebrow("${s.startDate()} · ${s.startTimeZone}")
                        FastingText(fastingDuration(s.elapsed(now)), 26)
                        Muted("Шуурхай бичлэг · ${fastingPlanLabel(s.plannedDurationSeconds)}")
                        Muted(
                            "${localTime(Instant.parse(s.startedAt).toEpochMilli())} → ${localTime(Instant.parse(s.endedAt).toEpochMilli())}"
                        )
                        if (s.note.isNotBlank()) FastingText(s.note)
                        s.checkIns.forEach { c ->
                            Muted(
                                "${localTime(Instant.parse(c.at).toEpochMilli())} · өлсгөлөн ${c.hunger?:"—"}/5 · эрчим хүч ${c.energy?:"—"}/5 · ${c.mood?:""}"
                            )
                        }
                        Row {
                            TextButton(
                                onClick = {
                                    editingId = s.id
                                    modal = "edit"
                                }
                            ) {
                                Text("Засах")
                            }
                            TextButton(
                                onClick = {
                                    editingId = s.id
                                    modal = "note"
                                }
                            ) {
                                Text("Тэмдэглэл")
                            }
                            TextButton(
                                onClick = {
                                    operation("delete", s.id)
                                    undo = s.id
                                }
                            ) {
                                Text("Устгах")
                            }
                        }
                    }
                }
                LifeCard {
                    FastingText("Долоо хоногийн хугацаа", 22)
                    sessions
                        .groupBy {
                            Instant.parse(it.startedAt)
                                .atZone(ZoneId.of(it.startTimeZone))
                                .toLocalDate()
                                .with(java.time.DayOfWeek.MONDAY)
                        }
                        .toSortedMap(reverseOrder())
                        .forEach { (week, rows) ->
                            Muted("$week · ${fastingDuration(rows.sumOf { it.elapsed(now) })}")
                        }
                    Muted("Хувийн ажиглалт нь шалтгаан, үр дагаврыг тогтоодоггүй.")
                }
            }
            "Learn" -> {
                FastingText("Бага зэрэг ойлголт", 24)
                Muted("Бүх уншилт нь орогнол эхлэхгүйгээр боломжтой.")
                catalog.cards.forEach { GuideCard(it, catalog) }
            }
            "Settings" -> {
                var settings by
                    remember(state.data.settings) { mutableStateOf(state.data.settings) }
                var enabled by remember { mutableStateOf(vm.fastingReminders.enabled) }
                var quietStart by rememberSaveable { mutableStateOf(settings.quietStart) }
                var quietEnd by rememberSaveable { mutableStateOf(settings.quietEnd) }
                var defaultHours by rememberSaveable {
                    mutableStateOf(
                        settings.defaultDurationSeconds?.let { (it / 3600.0).toString() } ?: ""
                    )
                }
                var plan by rememberSaveable { mutableStateOf("") }
                var error by rememberSaveable { mutableStateOf("") }
                LifeCard {
                    FastingText("Энэ төхөөрөмж дээр", 22)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Switch(
                            checked = enabled,
                            onCheckedChange = {
                                enabled = it
                                vm.fastingReminders.enabled = it
                            },
                        )
                        FastingText("Энэ төхөөрөмж дээр сануулаарай")
                    }
                    val allowed =
                        androidx.core.app.NotificationManagerCompat.from(context)
                            .areNotificationsEnabled()
                    Muted(
                        if (allowed) "Мэдээлэл өгөхийг зөвшөөрсөн. OS-ийн сэрэмжлүүлэх цаг хугацаа ойролцоогоор байна."
                        else "Мэдээлэлүүдийг Android тохиргоо дээр хориглоно."
                    )
                    Muted(
                        "Үйлчилсэн төхөөрөмж бүр нэг удаа мэдэгдэж болно. Онлайн эсвэл унтаж байгаа төхөөрөмжүүд сэрэмжлүүлгийг орхиж магадгүй юм. Энх тайвны цагийг хүндэтгэдэг."
                    )
                }
                LifeCard {
                    FastingText("Хамтарсан сонголтууд", 22)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(
                            settings.goalReminder,
                            { settings = settings.copy(goalReminder = it) },
                        )
                        FastingText("Зоогийн цаг")
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(
                            settings.milestoneReminders,
                            { settings = settings.copy(milestoneReminders = it) },
                        )
                        FastingText("Боловсролын хяналтын цэгүүд")
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(
                            settings.checkInReminders,
                            { settings = settings.copy(checkInReminders = it) },
                        )
                        FastingText("Сонголтын бүртгэл")
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(
                            settings.lockScreenDetails,
                            { settings = settings.copy(lockScreenDetails = it) },
                        )
                        FastingText("Бээлий дэлгэцийн нарийвчилсан үг")
                    }
                    OutlinedTextField(
                        quietStart,
                        { quietStart = it },
                        label = { Text("· HH:mm-ээс чимээгүй") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        quietEnd,
                        { quietEnd = it },
                        label = { Text("· HH:mm хүртэл") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        defaultHours,
                        { defaultHours = it },
                        label = { Text("Урьдчилсан цаг · сонголттой") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Action("Тохиргоо хадгалах") {
                        runCatching {
                                java.time.LocalTime.parse(quietStart)
                                java.time.LocalTime.parse(quietEnd)
                                val d =
                                    defaultHours
                                        .takeIf { it.isNotBlank() }
                                        ?.toDouble()
                                        ?.times(3600)
                                        ?.toLong()
                                require(d == null || d in 1..315360000)
                                operation("settings") {
                                    put(
                                        "settings",
                                        fastingSettingsPayload(
                                            settings.copy(
                                                quietStart =
                                                    java.time.LocalTime.parse(quietStart)
                                                        .toString()
                                                        .take(5),
                                                quietEnd =
                                                    java.time.LocalTime.parse(quietEnd)
                                                        .toString()
                                                        .take(5),
                                                defaultDurationSeconds = d,
                                            )
                                        ),
                                    )
                                }
                            }
                            .onFailure { error = "Энх тайван цаг хугацаа болон хугацааг шалгана уу." }
                    }
                }
                LifeCard {
                    FastingText("Санаалт хийх төлөвлөгөө", 22)
                    Muted("Санамж санамж хэзээ ч автоматаар орогнол эхлүүлэхгүй.")
                    OutlinedTextField(
                        plan,
                        { plan = it },
                        label = { Text("yyyy-MM-ddTHH:mm · орон нутгийн цаг") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Action("Сануулга хадгалах") {
                        runCatching {
                                val at = parseTime(plan)
                                require(at.isAfter(Instant.ofEpochMilli(now)))
                                operation("plan") {
                                    put(
                                        "reminder",
                                        buildJsonObject {
                                            put("id", UUID.randomUUID().toString())
                                            put("at", at.toString())
                                        },
                                    )
                                }
                            }
                            .onFailure { error = "Ирээдүйн орон нутгийн өдөр, цагийг сонгоно уу." }
                    }
                    if (state.data.futureReminder != null)
                        TextButton(onClick = { operation("plan") { put("reminder", JsonNull) } }) {
                            Text("Санах сануулга цуцлах")
                        }
                }
                if (error.isNotBlank()) Muted(error)
                Muted(
                    "Эмнэлгийн профайлыг цуглуулдаггүй. Түүх дэх бие даасан сеансуудыг устга. Таны хувийн бүртгэл нь баталгаажуулсан хадгаламж дамжуулан синхронижуулагддаг."
                )
            }
        }
        if (state.catalogVersion > catalog.version)
            Muted(
                "Шинэ удирдамж байгаа. Үүнийг уншихын тулд Life-г шинэчлээрэй; таны таймер үргэлжлүүлэн ажиллаж байна."
            )
        Spacer(Modifier.height(20.dp))
    }
    if (modal != null)
        Dialog(onDismissRequest = { modal = null }) {
            Surface(
                shape = androidx.compose.foundation.shape.RoundedCornerShape(24.dp),
                color = lifeColors.card,
            ) {
                Column(
                    Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    FastingText(
                        when (modal) {
                            "end" -> "Төгсгөлөө бичээрэй"
                            "note" -> "Өөртөө зориулсан тэмдэглэл"
                            "check" -> "Та өөрийгөө хэрхэн мэдэрч байна вэ?"
                            else -> "Бага зай гаргаарай"
                        },
                        24,
                    )
                    var amount by
                        rememberSaveable(modal, editingId) {
                            mutableStateOf(
                                if (modal == "edit")
                                    editing?.plannedDurationSeconds?.let {
                                        (it / 3600.0).toString()
                                    } ?: ""
                                else
                                    state.data.settings.defaultDurationSeconds?.let {
                                        (it / 3600.0).toString()
                                    } ?: ""
                            )
                        }
                    var marathon by
                        rememberSaveable(modal, editingId) {
                            mutableStateOf(
                                modal == "edit" && editing?.plannedDurationSeconds == null
                            )
                        }
                    var days by rememberSaveable(modal) { mutableStateOf(false) }
                    var extraHours by rememberSaveable(modal) { mutableStateOf("0") }
                    var extraMinutes by rememberSaveable(modal) { mutableStateOf("0") }
                    var start by
                        rememberSaveable(modal, editingId) {
                            mutableStateOf(
                                if (modal == "edit")
                                    localTime(Instant.parse(editing!!.startedAt).toEpochMilli())
                                else ""
                            )
                        }
                    var end by
                        rememberSaveable(modal, editingId) {
                            mutableStateOf(
                                localTime(
                                    editing?.endedAt?.let { Instant.parse(it).toEpochMilli() }
                                        ?: now
                                )
                            )
                        }
                    var note by
                        rememberSaveable(modal, editingId) { mutableStateOf(editing?.note ?: "") }
                    var ack by rememberSaveable(modal) { mutableStateOf(false) }
                    var extended by rememberSaveable(modal) { mutableStateOf(false) }
                    var confirm by rememberSaveable(modal) { mutableStateOf(false) }
                    var remind by
                        rememberSaveable(modal) { mutableStateOf(state.data.settings.goalReminder) }
                    var error by rememberSaveable(modal) { mutableStateOf("") }
                    var hunger by rememberSaveable { mutableStateOf("") }
                    var energy by rememberSaveable { mutableStateOf("") }
                    var mood by rememberSaveable { mutableStateOf("") }
                    if (modal == "start" || modal == "edit") {
                        Row(Modifier.horizontalScroll(rememberScrollState())) {
                            listOf(12, 14, 16, 18).forEach { h ->
                                TextButton(
                                    onClick = {
                                        marathon = false
                                        amount = h.toString()
                                        days = false
                                        extraHours = "0"
                                        extraMinutes = "0"
                                        confirm = false
                                    }
                                ) {
                                    Text("${h}h")
                                }
                            }
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Switch(
                                marathon,
                                {
                                    marathon = it
                                    confirm = false
                                },
                            )
                            FastingText("Марафон · хугацаагүй")
                        }
                        if (!marathon) {
                            OutlinedTextField(
                                amount,
                                {
                                    amount = it
                                    confirm = false
                                },
                                label = { Text("Үргэлжлэх хугацаа") },
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Switch(
                                    days,
                                    {
                                        days = it
                                        confirm = false
                                    },
                                )
                                FastingText(if (days) "Өдөр · 24 цаг өнгөрчээ" else "Цаг")
                            }
                            OutlinedTextField(
                                extraHours,
                                {
                                    extraHours = it
                                    confirm = false
                                },
                                label = { Text("Нэмэлт цагийн хугацаа") },
                                modifier = Modifier.fillMaxWidth(),
                            )
                            OutlinedTextField(
                                extraMinutes,
                                {
                                    extraMinutes = it
                                    confirm = false
                                },
                                label = { Text("Нэмэлт минут") },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                        OutlinedTextField(
                            start,
                            {
                                start = it
                                confirm = false
                            },
                            label = { Text("Сүүлийн калори · yyyy-MM-ddTHH:mm") },
                            placeholder = { Text("Цэвэр нь одоо гэсэн үг юм") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        if (modal == "edit" && editing?.endedAt != null)
                            OutlinedTextField(
                                end,
                                {
                                    end = it
                                    confirm = false
                                },
                                label = { Text("Бодит төгсгөл") },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        if (modal == "start") {
                            val c = catalog.cards.first { it.id == "suitability" }
                            Muted(c.body + " " + c.tryThis)
                            Muted(
                                "Зөвхөн усанд оройтохыг зөвшөөрдөг. Өөрийнх нь асрамжийн зааварчилгааг дагаж мөрдөх."
                            )
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Checkbox(ack, { ack = it })
                                FastingText("Би энэ зааварчилгааг уншсан.")
                            }
                        }
                        val seconds: Long? =
                            if (marathon) null
                            else
                                runCatching {
                                        ((amount.toDouble() * (if (days) 24 else 1) +
                                                extraHours.toDouble()) * 3600 +
                                                extraMinutes.toDouble() * 60)
                                            .toLong()
                                    }
                                    .getOrDefault(0)
                        if (modal == "start" && !marathon)
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Checkbox(remind, { remind = it })
                                FastingText("Ашигласан төхөөрөмжүүдэд зорилгын сануулга")
                            }
                        if (seconds != null && seconds >= 86400) {
                            Muted(
                                "Урт хугацаагаар оройтох нь эрсдэлтэй байж болно. Урт хугацаагаар оройтохоос өмнө бие даасан клиникийн зөвлөгөө аваарай. Богино хугацаанд оройтох нь аюулгүй эсэх нь баталгаагүй."
                            )
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Checkbox(extended, { extended = it })
                                FastingText("Би энэ мэдэгдлийг ойлгож байна.")
                            }
                        }
                        if (confirm)
                            Muted(
                                "${fastingPlanLabel(seconds)}\nStart ${if(start.isBlank())localTime(now) else start}\n${seconds?.let { duration -> "Intended end ${runCatching{localTime((if(start.isBlank())now else parseTime(start).toEpochMilli())+duration*1000)}.getOrDefault("—")}" } ?: "No fixed end time"}"
                            )
                        Action(
                            if (confirm) if (modal == "start") "Мацаг эхлүүлэх" else "Засахыг хадгалах"
                            else "Шинжилгээний төлөвлөгөө",
                            enabled =
                                (modal != "start" || ack) &&
                                    (seconds == null || seconds < 86400 || extended),
                        ) {
                            runCatching {
                                    require(seconds == null || seconds in 1..315360000)
                                    val begin =
                                        if (start.isBlank()) Instant.ofEpochMilli(now)
                                        else parseTime(start)
                                    require(!begin.isAfter(Instant.ofEpochMilli(now)))
                                    if (!confirm) {
                                        confirm = true
                                        return@runCatching
                                    }
                                    if (modal == "start") {
                                        operation("start", UUID.randomUUID().toString()) {
                                            put("startedAt", begin.toString())
                                            put(
                                                "plannedDurationSeconds",
                                                seconds?.let { JsonPrimitive(it) } ?: JsonNull,
                                            )
                                            put("startTimeZone", ZoneId.systemDefault().id)
                                        }
                                        if (!marathon && remind != state.data.settings.goalReminder)
                                            operation("settings") {
                                                put(
                                                    "settings",
                                                    fastingSettingsPayload(
                                                        state.data.settings.copy(
                                                            goalReminder = remind
                                                        )
                                                    ),
                                                )
                                            }
                                    } else
                                        operation("update", editing!!.id) {
                                            put("startedAt", begin.toString())
                                            put(
                                                "plannedDurationSeconds",
                                                seconds?.let { JsonPrimitive(it) } ?: JsonNull,
                                            )
                                            if (editing.endedAt != null)
                                                put("endedAt", parseTime(end).toString())
                                        }
                                    modal = null
                                }
                                .onFailure {
                                    error =
                                        "Цаг хугацаа болон цаг мөрийг шалгана уу. Бодит эхлэл ирээдүйд байж болохгүй."
                                }
                        }
                    } else if (modal == "end") {
                        Muted("Урьд нь дуусах нь хэвийн үр дүн юм. Та яг хэзээ дууссан бэ гэдгийг бичээрэй.")
                        OutlinedTextField(
                            end,
                            { end = it },
                            label = { Text("Бодит төгсгөл · yyyy-MM-ddTHH:mm") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            note,
                            { note = it },
                            label = { Text("Сонголтын тэмдэглэл") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        val ending =
                            if ((editing?.elapsed(now) ?: 0) > 5 * 86400) "long-ending"
                            else if ((editing?.elapsed(now) ?: 0) >= 86400) "extended-ending"
                            else "meal"
                        Muted(
                            catalog.cards
                                .first { it.id == ending }
                                .let { it.body + " " + it.tryThis }
                        )
                        Action("Мацаг дуусгаж бүртгэх") {
                            runCatching {
                                    val at = parseTime(end)
                                    require(
                                        at.isAfter(Instant.parse(editing!!.startedAt)) &&
                                            !at.isAfter(Instant.ofEpochMilli(now))
                                    )
                                    operation("end", editing.id) {
                                        put("endedAt", at.toString())
                                        put("note", note)
                                    }
                                    modal = null
                                }
                                .onFailure {
                                    error = "Эцэст нь эхлэхээс хойш байх ёстой бөгөөд ирээдүйд байж болохгүй."
                                }
                        }
                    } else if (modal == "note") {
                        OutlinedTextField(
                            note,
                            { note = it.take(10000) },
                            label = { Text("Таны тэмдэглэл") },
                            minLines = 4,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Action("Санах тэмдэглэл") {
                            operation("note", editing!!.id) { put("note", note) }
                            modal = null
                        }
                    } else {
                        Muted("Сонголтын ажиглалтууд. Үр дүн нь 1 (доод) -аас 5 (дээд) хүртэлх байна.")
                        OutlinedTextField(
                            hunger,
                            { hunger = it },
                            label = { Text("Өлсгөлөн · 1–5 эсвэл хоосон") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            energy,
                            { energy = it },
                            label = { Text("Эрч хүч · 1–5 эсвэл хоосон") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            mood,
                            { mood = it.take(100) },
                            label = { Text("Сэтгэл · сонголттой") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        TextButton(onClick = { mood = "Би сайн биш байна" }) {
                            Text("Би сайн биш байна")
                        }
                        if (mood == "I don't feel well") {
                            Muted(catalog.cards.first { it.id == "unwell" }.tryThis)
                            Action("Одоо дуусгах") {
                                operation("end", editing!!.id) {
                                    put("endedAt", Instant.ofEpochMilli(now).toString())
                                }
                                modal = null
                            }
                        }
                        Action("Бүртгэлийг хадгалах") {
                            runCatching {
                                    require(
                                        listOf(hunger, energy).all {
                                            it.isBlank() || it.toInt() in 1..5
                                        }
                                    )
                                    operation("check-in", editing!!.id) {
                                        put(
                                            "checkIn",
                                            buildJsonObject {
                                                put("id", UUID.randomUUID().toString())
                                                put("at", Instant.ofEpochMilli(now).toString())
                                                if (hunger.isNotBlank())
                                                    put("hunger", hunger.toInt())
                                                if (energy.isNotBlank())
                                                    put("energy", energy.toInt())
                                                if (mood.isNotBlank()) put("mood", mood)
                                            },
                                        )
                                    }
                                    modal = null
                                }
                                .onFailure { error = "Үнэлгээг 1–5 хооронд оруулах эсвэл хоосон үлдээнэ үү." }
                        }
                    }
                    if (error.isNotBlank()) Muted(error)
                    TextButton(onClick = { modal = null }) { Text("Хаах") }
                }
            }
        }
}
