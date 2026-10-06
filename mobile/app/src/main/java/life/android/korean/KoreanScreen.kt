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
            Text("Korean weekly grades", color = lifeColors.text, style = MaterialTheme.typography.headlineSmall)
            Muted("Enter one score per week. Weeks run Monday to Sunday.")
            OutlinedTextField(value = date, onValueChange = { date = it }, label = { Text("Date (YYYY-MM-DD)") }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(value = score, onValueChange = { score = it }, label = { Text("Score") }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(value = total, onValueChange = { total = it }, label = { Text("Maximum score") }, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(value = notes, onValueChange = { notes = it.take(2000) }, label = { Text("Notes (optional)") }, modifier = Modifier.fillMaxWidth())
            val week = runCatching { LocalDate.parse(date).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)).toString() }.getOrNull()
            val existing = state.data.grades.find { it.week == week }
            if (existing != null) Muted("Saving replaces this week's ${existing.score} / ${existing.total}.")
            Button(enabled = !state.busy && state.loaded, onClick = {
                val s = score.toDoubleOrNull(); val t = total.toDoubleOrNull()
                if (week == null || s == null || t == null || !s.isFinite() || !t.isFinite() || t <= 0 || s < 0 || s > t) error = "Enter a valid date and a score between zero and the maximum."
                else { error = ""; vm.koreanAction(KoreanOperation("save", grade = KoreanGrade(week, s, t, notes))) }
            }) { Text(if (existing == null) "Save score" else "Update score") }
            TextButton(enabled = !state.busy, onClick = vm::refreshKorean) { Text(if (state.busy) "Syncing…" else "Refresh grades") }
            if (error.isNotEmpty()) Text(error, color = lifeColors.bad)
            state.error?.let { Text(it, color = lifeColors.bad) }
        } }
        item { Text("Grade history", color = lifeColors.text, style = MaterialTheme.typography.titleLarge) }
        if (state.loaded && state.data.grades.isEmpty()) item { Muted("No grades yet. Add your first score above.") }
        items(state.data.grades, key = { it.week }) { g -> LifeCard {
            Text("Week of ${g.week}", color = lifeColors.text)
            Text("${g.score} / ${g.total} (${kotlin.math.round(g.score / g.total * 100).toInt()}%)", color = lifeColors.text)
            if (g.notes.isNotBlank()) Muted(g.notes)
            Row { TextButton(onClick = { date = g.week; score = g.score.toString(); total = g.total.toString(); notes = g.notes }) { Text("Edit") }; TextButton(enabled = !state.busy, onClick = { deleting = g }) { Text("Delete") } }
        } }
    }
    deleting?.let { g -> AlertDialog(onDismissRequest = { deleting = null }, title = { Text("Delete weekly score?") }, text = { Text("Week of ${g.week}") }, confirmButton = { TextButton(onClick = { vm.koreanAction(KoreanOperation("delete", grade = g)); deleting = null }) { Text("Delete") } }, dismissButton = { TextButton(onClick = { deleting = null }) { Text("Cancel") } }) }
}
