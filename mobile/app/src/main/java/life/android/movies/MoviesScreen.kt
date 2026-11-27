package life.android.movies

import androidx.compose.foundation.Image
import androidx.compose.ui.res.painterResource
import life.android.R
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import life.android.ui.LifeViewModel
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

@Composable fun MoviesScreen(vm: LifeViewModel) {
    val state by vm.movies.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var filter by rememberSaveable { mutableStateOf("all") }
    var results by remember { mutableStateOf<List<MovieTitle>?>(null) }
    var searching by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    val current = state.data.items.find { it.key == selected }
    val enabled = state.loaded && !state.busy && !state.needsRefresh && !adding
    LaunchedEffect(Unit) { vm.refreshMovies() }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("Киноны хяналт", color = lifeColors.text, style = MaterialTheme.typography.titleLarge)
            TextButton(enabled = !state.busy, onClick = vm::refreshMovies) { Text(if (state.busy) "Синк хийж байна…" else "Синк хийх") }
        }
        state.error?.let { Text(it, color = lifeColors.bad, modifier = Modifier.padding(horizontal = 16.dp)) }
        error?.let { Text(it, color = lifeColors.bad, modifier = Modifier.padding(horizontal = 16.dp)) }
        if (current != null) {
            MovieDetails(vm, current, enabled, onBack = { selected = null })
        } else LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { LifeCard {
                Text("Дараагийн түүхийгээ олох", color = lifeColors.text, style = MaterialTheme.typography.titleMedium)
                OutlinedTextField(value = query, onValueChange = { query = it.take(200) }, label = { Text("Кино эсвэл телевизийн шоу") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Button(enabled = !searching && query.trim().length >= 2, onClick = {
                    searching = true; error = null; results = null
                    scope.launch {
                        try { val result = vm.movies.catalog(MovieRequest(action = "search", query = query))
                            if (result.ok) results = result.titles.orEmpty() else error = result.error
                        } finally { searching = false }
                    }
                }) { Text(if (searching) "Хайж байна…" else "Хайх") }
            } }
            results?.let { found ->
                item { Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                    Muted(if (found.isEmpty()) "Ямар ч нэр олдсонгүй." else "Хайлтын үр дүн")
                    TextButton(onClick = { results = null }) { Text("Хаах") }
                } }
                items(found, key = { "result:${it.key}" }) { title -> LifeCard {
                    TitleHeader(title)
                    Muted(title.overview.ifBlank { "Нийтлэл байхгүй." }, maxLines = 3)
                    val exists = state.data.items.any { it.key == title.key }
                    Button(enabled = enabled && !exists, onClick = {
                        adding = true; error = null
                        scope.launch {
                            try { val detail = vm.movies.catalog(MovieRequest(action = "details", id = title.id, mediaType = title.mediaType))
                                if (detail.ok && detail.title != null) {
                                    vm.movies.operation(MovieRequest(action = "add", title = detail.title))
                                    if (vm.movies.state.value.data.items.any { it.key == title.key }) { selected = title.key; results = null }
                                } else error = detail.error
                            } finally { adding = false }
                        }
                    }) { Text(if (exists) "Өмнө нь нэмсэн" else "Үзэх жагсаалтад нэмэх") }
                } }
            }
            item { Text("Таны үзэх жагсаалт · ${state.data.items.size}", color = lifeColors.text, style = MaterialTheme.typography.titleLarge) }
            item { Choice("Шүүх", filter, listOf("all") + movieStatuses) { filter = it } }
            if (!state.loaded) item { Muted(if (state.busy) "Үзэх жагсаалтаа ачаалах…" else "Үзэх жагсаалтаа ачахад Синхронжуулалт дээр дарна уу.") }
            if (state.loaded && state.data.items.isEmpty()) item { Muted("Эхний кино эсвэл шоугаа нэмэхийн тулд дээрээс хайж үзээрэй. Үзэх дарааллыг тохируулахын тулд нэрсийг дээш, доош шилжүүлээрэй.") }
            items(state.data.items.filter { filter == "all" || it.status == filter }, key = { it.key }) { title ->
                val index = state.data.items.indexOf(title)
                LifeCard {
                    Muted("#${index + 1} · ${title.status}")
                    TitleHeader(title)
                    if (title.mediaType == "tv") Muted("${title.episodes.values.count { it == "watched" }} үзсэн · ${title.episodes.values.count { it == "skipped" }} орхигдсон · ${title.episodeCount} ангиуд")
                    Row(Modifier.horizontalScroll(rememberScrollState())) {
                        TextButton(onClick = { selected = title.key }) { Text(if (title.status == "watching") "Үргэлжлүүлэх" else "Нээх") }
                        TextButton(enabled = enabled && index > 0, onClick = { vm.movieAction(MovieRequest(action = "move", key = title.key, direction = -1)) }) { Text("Дээд хөдлөх") }
                        TextButton(enabled = enabled && index < state.data.items.lastIndex, onClick = { vm.movieAction(MovieRequest(action = "move", key = title.key, direction = 1)) }) { Text("Доор хөдлөх") }
                    }
                }
            }
            item { MovieCredits() }
        }
    }
}

@Composable private fun TitleHeader(title: MovieTitle) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        MoviePoster(title.posterPath, title.title)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(title.title, color = lifeColors.text, style = MaterialTheme.typography.titleMedium)
            Muted("${title.year} · ${if (title.mediaType == "tv") "TV series" else "Movie"}")
            if (title.mediaType == "tv") Muted("${title.seasons.count { it.number > 0 }} улирал")
        }
    }
}

private fun movieOptionLabel(value: String): String = when (value) {
    "planning" -> "Үзэхээр төлөвлөсөн"
    "watching" -> "Үзэж байгаа"
    "paused" -> "Түр зогсоосон"
    "dropped" -> "Цааш үзэхгүй"
    "completed" -> "Үзэж дууссан"
    "watched" -> "Үзсэн"
    "skipped" -> "Алгассан"
    "unwatched" -> "Үзээгүй"
    else -> value
}

@Composable private fun Choice(label: String, value: String, choices: List<String>, enabled: Boolean = true, onChoose: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(enabled = enabled, onClick = { expanded = true }) { Text("$label: ${movieOptionLabel(value)} ▾") }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            choices.forEach { option -> DropdownMenuItem(text = { Text(movieOptionLabel(option)) }, onClick = { expanded = false; onChoose(option) }) }
        }
    }
}

@Composable private fun MovieDetails(vm: LifeViewModel, title: MovieTitle, enabled: Boolean, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var notes by rememberSaveable(title.key) { mutableStateOf(title.notes) }
    var episodes by remember(title.key) { mutableStateOf<List<MovieEpisode>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    var deleting by remember { mutableStateOf(false) }
    var through by remember { mutableStateOf<MovieEpisode?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    LaunchedEffect(title.key, title.currentSeason, retry) {
        if (title.mediaType != "tv") return@LaunchedEffect
        episodes = emptyList(); loading = true; error = null
        try { val result = vm.movies.catalog(MovieRequest(action = "season", id = title.id, season = title.currentSeason))
            if (result.ok) episodes = result.episodes.orEmpty() else error = result.error
        } finally { loading = false }
    }
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { TextButton(onClick = onBack) { Text("← Хэвлэлийн жагсаалт") } }
        item { LifeCard {
            TitleHeader(title)
            Muted(title.overview.ifBlank { "Нийтлэл байхгүй." }, maxLines = Int.MAX_VALUE)
            Choice("Төлөв", title.status, movieStatuses, enabled) { vm.movieAction(MovieRequest(action = "update", key = title.key, status = it)) }
            TextButton(enabled = enabled && !refreshing, onClick = {
                refreshing = true; error = null
                scope.launch {
                    try { val result = vm.movies.catalog(MovieRequest(action = "details", id = title.id, mediaType = title.mediaType))
                        if (result.ok && result.title != null) { vm.movies.operation(MovieRequest(action = "metadata", title = result.title)); retry++ }
                        else error = result.error
                    } finally { refreshing = false }
                }
            }) { Text(if (refreshing) "Шинэчилж байна…" else "Нарийн бичгийн мэдээллийг шинэчлэх") }
            OutlinedTextField(value = notes, onValueChange = { notes = it.take(2000) }, label = { Text("тэмдэглэл / хаана зогсоосон") }, modifier = Modifier.fillMaxWidth())
            Button(enabled = enabled && notes != title.notes, onClick = { vm.movieAction(MovieRequest(action = "update", key = title.key, notes = notes)) }) { Text("тэмдэглэлийг хадгалах") }
        } }
        error?.let { message -> item { Text(message, color = lifeColors.bad); TextButton(onClick = { retry++ }) { Text("Дахин оролдох") } } }
        if (title.mediaType == "tv") {
            item {
                val seasons = title.seasons.ifEmpty { listOf(MovieSeason(title.currentSeason)) }
                Choice("Цаг үе", title.currentSeason.toString(), seasons.map { it.number.toString() }, enabled) { vm.movieAction(MovieRequest(action = "update", key = title.key, currentSeason = it.toInt())) }
                Muted("0 улирал нь онцгой үзэгдлүүдийг агуулдаг. Эпизодын тодорхойлолтыг үзэх эсвэл илчлэх хүртэл нууцлагддаг.")
            }
            if (loading) item { Muted("Эпизодууд ачаалал…") }
            if (!loading && error == null && episodes.isEmpty()) item { Muted("Ангийн мэдээлэл одоогоор алга.") }
            val next = episodes.firstOrNull { title.episodes[it.key] == null && (it.airDate.isBlank() || it.airDate <= java.time.LocalDate.now().toString()) }
            if (next != null) item { Text("Энэ улирлын дараагийнх: E${next.number} · ${next.name}", color = lifeColors.accent) }
            items(episodes, key = { it.key }) { episode ->
                val status = title.episodes[episode.key] ?: "unwatched"
                var reveal by rememberSaveable(title.key, episode.key) { mutableStateOf(false) }
                LifeCard {
                    Text("E${episode.number} · ${episode.name}", color = lifeColors.text, style = MaterialTheme.typography.titleMedium)
                    Muted(episode.airDate.ifBlank { "Дуулах өдөр нь тодорхойгүй" })
                    Choice("Эпизод", status, listOf("unwatched", "watched", "skipped"), enabled) { vm.movieAction(MovieRequest(action = "episode", key = title.key, season = episode.season, episode = episode.number, status = it)) }
                    if (status == "watched" || reveal) Muted(episode.overview.ifBlank { "Нийтлэл байхгүй." }, maxLines = Int.MAX_VALUE)
                    else TextButton(onClick = { reveal = true }) { Text("Товчлолыг илчлэх (спойлер)") }
                    TextButton(enabled = enabled, onClick = { through = episode }) { Text("Эндээс үзсэн") }
                }
            }
        }
        item { TextButton(enabled = enabled, onClick = { deleting = true }) { Text("Жагсаалтаас хасах", color = lifeColors.bad) } }
        item { MovieCredits() }
    }
    if (deleting) AlertDialog(onDismissRequest = { deleting = false }, title = { Text("${title.title}-г устгах уу?") }, text = { Text("Энэ нь хадгалагдсан дэвшлийг нь мөн устгадаг.") }, confirmButton = { TextButton(onClick = { vm.movieAction(MovieRequest(action = "remove", key = title.key)); deleting = false }) { Text("Хасах") } }, dismissButton = { TextButton(onClick = { deleting = false }) { Text("Цуцлах") } })
    through?.let { episode -> AlertDialog(onDismissRequest = { through = null }, title = { Text("E${episode.number}-ийг дамжуулан тэмдэглэсэн үү?") }, text = { Text("Зөвхөн энэ улиралд хамаарах. Үлдсэн ангиуд нь үдсэн хэвээр байна.") }, confirmButton = { TextButton(onClick = { vm.movieAction(MovieRequest(action = "episode", key = title.key, season = episode.season, episode = episode.number, status = "watched", through = true)); through = null }) { Text("Үзсэн гэж тэмдэглэх") } }, dismissButton = { TextButton(onClick = { through = null }) { Text("Цуцлах") } }) }
}

@Composable private fun MovieCredits() {
    val uri = LocalUriHandler.current
    Column {
        TextButton(onClick = { uri.openUri("https://www.themoviedb.org") }) { Image(painterResource(R.drawable.tmdb_logo), "TMDB", modifier = Modifier.width(154.dp).height(20.dp)) }
        Muted("Энэ бүтээгдэхүүн нь TMDB API ашигладаг боловч TMDB-ийн дэмжлэг эсвэл гэрчилгээгүй.", maxLines = Int.MAX_VALUE)
    }
}
