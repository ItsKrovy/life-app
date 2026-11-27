package life.android.korean
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import life.android.ui.LifeViewModel
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors
import java.time.LocalDate
import java.time.temporal.TemporalAdjusters
import java.time.DayOfWeek
@Composable fun KoreanScreen(vm: LifeViewModel) {
    val state by vm.korean.state.collectAsStateWithLifecycle()
    var date by rememberSaveable { mutableStateOf(LocalDate.now().toString()) }
    var score by rememberSaveable { mutableStateOf("") }
    var total by rememberSaveable { mutableStateOf("100") }
    var notes by rememberSaveable { mutableStateOf("") }
    var error by rememberSaveable { mutableStateOf("") }
    var deleting by remember { mutableStateOf<KoreanGrade?>(null) }
    LaunchedEffect(Unit) { vm.refreshKorean() }
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { LifeCard {
            Text("Солонгосын долоо хоногийн үнэлгээ", color = lifeColors.text, style = MaterialTheme.typography.headlineSmall)
            Muted("Долоо хоногт нэг оноо оруулна уу. Долоо хоног нь Даваа гарагаас Ням гараг хүртэл үргэлжилдэг.")
            OutlinedTextField(value = date, onValueChange = { date = it }, label = { Text("Өдрийн тэмдэглэл (YYYY-MM-DD)") }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(value = score, onValueChange = { score = it }, label = { Text("Оноо") }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(value = total, onValueChange = { total = it }, label = { Text("Дээд оноо") }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(value = notes, onValueChange = { notes = it.take(2000) }, label = { Text("Санамж бичиг (зөвчлөх боломжгүй)") }, modifier = Modifier.fillMaxWidth())
            val week = runCatching { LocalDate.parse(date).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)).toString() }.getOrNull()
            val existing = state.data.grades.find { it.week == week }
            if (existing != null) Muted("Хадгалах нь энэ долоо хоногийн ${existing.score} / ${existing.total}-г орлож байна.")
            Button(enabled = !state.busy && state.loaded, onClick = {
                val s = score.toDoubleOrNull(); val t = total.toDoubleOrNull()
                if (week == null || s == null || t == null || !s.isFinite() || !t.isFinite() || t <= 0 || s < 0 || s > t) error = "Саналтай өдөр болон нөлөөс дээд зэргийн хоорондох оноог оруулна уу."
                else { error = ""; vm.koreanAction(KoreanOperation("save", grade = KoreanGrade(week, s, t, notes))) }
            }) { Text(if (existing == null) "Оноо хадгалах" else "Шинэчлэлийн оноо") }
            TextButton(enabled = !state.busy, onClick = vm::refreshKorean) { Text(if (state.busy) "Синк хийж байна…" else "Дүнг шинэчлэх") }
            if (error.isNotEmpty()) Text(error, color = lifeColors.bad)
            state.error?.let { Text(it, color = lifeColors.bad) }
        } }
        item { Text("Сургуулийн түүх", color = lifeColors.text, style = MaterialTheme.typography.titleLarge) }
        if (state.loaded && state.data.grades.isEmpty()) item { Muted("Одоогоор үнэлгээ байхгүй. Дээрх эхний оноогоо нэмээрэй.") }
        items(state.data.grades, key = { it.week }) { g -> LifeCard {
            Text("${g.week} долоо хоног", color = lifeColors.text)
            Text("${g.score} / ${g.total} (${kotlin.math.round(g.score / g.total * 100).toInt()}%)", color = lifeColors.text)
            if (g.notes.isNotBlank()) Muted(g.notes)
            Row { TextButton(onClick = { date = g.week; score = g.score.toString(); total = g.total.toString(); notes = g.notes }) { Text("Засах") }; TextButton(enabled = !state.busy, onClick = { deleting = g }) { Text("Устгах") } }
        } }
    }
    deleting?.let { g -> AlertDialog(onDismissRequest = { deleting = null }, title = { Text("Долоо хоногийн оноог устгах уу?") }, text = { Text("${g.week} долоо хоног") }, confirmButton = { TextButton(onClick = { vm.koreanAction(KoreanOperation("delete", grade = g)); deleting = null }) { Text("Устгах") } }, dismissButton = { TextButton(onClick = { deleting = null }) { Text("Цуцлах") } }) }
}
