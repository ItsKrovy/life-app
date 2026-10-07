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
            Text("Movie Tracking", color = lifeColors.text, style = MaterialTheme.typography.titleLarge)
            TextButton(enabled = !state.busy, onClick = vm::refreshMovies) { Text(if (state.busy) "Syncing…" else "Sync") }
        }
        state.error?.let { Text(it, color = lifeColors.bad, modifier = Modifier.padding(horizontal = 16.dp)) }
        error?.let { Text(it, color = lifeColors.bad, modifier = Modifier.padding(horizontal = 16.dp)) }
        if (current != null) {
            MovieDetails(vm, current, enabled, onBack = { selected = null })
        } else LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { LifeCard {
                Text("Find your next story", color = lifeColors.text, style = MaterialTheme.typography.titleMedium)
                OutlinedTextField(value = query, onValueChange = { query = it.take(200) }, label = { Text("Movie or TV show") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Button(enabled = !searching && query.trim().length >= 2, onClick = {
                    searching = true; error = null; results = null
                    scope.launch {
                        try { val result = vm.movies.catalog(MovieRequest(action = "search", query = query))
                            if (result.ok) results = result.titles.orEmpty() else error = result.error
                        } finally { searching = false }
                    }
                }) { Text(if (searching) "Searching…" else "Search") }
            } }
            results?.let { found ->
                item { Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                    Muted(if (found.isEmpty()) "No titles found." else "Search results")
                    TextButton(onClick = { results = null }) { Text("Close") }
                } }
                items(found, key = { "result:${it.key}" }) { title -> LifeCard {
                    TitleHeader(title)
                    Muted(title.overview.ifBlank { "No synopsis available." }, maxLines = 3)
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
                    }) { Text(if (exists) "Already added" else "Add to watchlist") }
                } }
            }
            item { Text("Your watchlist · ${state.data.items.size}", color = lifeColors.text, style = MaterialTheme.typography.titleLarge) }
            item { Choice("Filter", filter, listOf("all") + movieStatuses) { filter = it } }
            if (!state.loaded) item { Muted(if (state.busy) "Loading your watchlist…" else "Tap Sync to load your watchlist.") }
            if (state.loaded && state.data.items.isEmpty()) item { Muted("Search above to add your first movie or show. Move titles up and down to set your viewing order.") }
            items(state.data.items.filter { filter == "all" || it.status == filter }, key = { it.key }) { title ->
                val index = state.data.items.indexOf(title)
                LifeCard {
                    Muted("#${index + 1} · ${title.status}")
                    TitleHeader(title)
                    if (title.mediaType == "tv") Muted("${title.episodes.values.count { it == "watched" }} watched · ${title.episodes.values.count { it == "skipped" }} skipped · ${title.episodeCount} episodes")
                    Row(Modifier.horizontalScroll(rememberScrollState())) {
                        TextButton(onClick = { selected = title.key }) { Text(if (title.status == "watching") "Continue" else "Open") }
                        TextButton(enabled = enabled && index > 0, onClick = { vm.movieAction(MovieRequest(action = "move", key = title.key, direction = -1)) }) { Text("Move up") }
                        TextButton(enabled = enabled && index < state.data.items.lastIndex, onClick = { vm.movieAction(MovieRequest(action = "move", key = title.key, direction = 1)) }) { Text("Move down") }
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
            if (title.mediaType == "tv") Muted("${title.seasons.count { it.number > 0 }} seasons")
        }
    }
}

@Composable private fun Choice(label: String, value: String, choices: List<String>, enabled: Boolean = true, onChoose: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(enabled = enabled, onClick = { expanded = true }) { Text("$label: ${value.replaceFirstChar { it.uppercase() }} ▾") }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            choices.forEach { option -> DropdownMenuItem(text = { Text(option.replaceFirstChar { it.uppercase() }) }, onClick = { expanded = false; onChoose(option) }) }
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
        item { TextButton(onClick = onBack) { Text("← Watchlist") } }
        item { LifeCard {
            TitleHeader(title)
            Muted(title.overview.ifBlank { "No synopsis available." }, maxLines = Int.MAX_VALUE)
            Choice("Status", title.status, movieStatuses, enabled) { vm.movieAction(MovieRequest(action = "update", key = title.key, status = it)) }
            TextButton(enabled = enabled && !refreshing, onClick = {
                refreshing = true; error = null
                scope.launch {
                    try { val result = vm.movies.catalog(MovieRequest(action = "details", id = title.id, mediaType = title.mediaType))
                        if (result.ok && result.title != null) { vm.movies.operation(MovieRequest(action = "metadata", title = result.title)); retry++ }
                        else error = result.error
                    } finally { refreshing = false }
                }
            }) { Text(if (refreshing) "Refreshing…" else "Refresh title information") }
            OutlinedTextField(value = notes, onValueChange = { notes = it.take(2000) }, label = { Text("Notes / where you stopped") }, modifier = Modifier.fillMaxWidth())
            Button(enabled = enabled && notes != title.notes, onClick = { vm.movieAction(MovieRequest(action = "update", key = title.key, notes = notes)) }) { Text("Save notes") }
        } }
        error?.let { message -> item { Text(message, color = lifeColors.bad); TextButton(onClick = { retry++ }) { Text("Retry") } } }
        if (title.mediaType == "tv") {
            item {
                val seasons = title.seasons.ifEmpty { listOf(MovieSeason(title.currentSeason)) }
                Choice("Season", title.currentSeason.toString(), seasons.map { it.number.toString() }, enabled) { vm.movieAction(MovieRequest(action = "update", key = title.key, currentSeason = it.toInt())) }
                Muted("Season 0 contains specials. Episode descriptions stay hidden until watched or revealed.")
            }
            if (loading) item { Muted("Loading episodes…") }
            if (!loading && error == null && episodes.isEmpty()) item { Muted("No episode information is available yet.") }
            val next = episodes.firstOrNull { title.episodes[it.key] == null && (it.airDate.isBlank() || it.airDate <= java.time.LocalDate.now().toString()) }
            if (next != null) item { Text("Next in this season: E${next.number} · ${next.name}", color = lifeColors.accent) }
            items(episodes, key = { it.key }) { episode ->
                val status = title.episodes[episode.key] ?: "unwatched"
                var reveal by rememberSaveable(title.key, episode.key) { mutableStateOf(false) }
                LifeCard {
                    Text("E${episode.number} · ${episode.name}", color = lifeColors.text, style = MaterialTheme.typography.titleMedium)
                    Muted(episode.airDate.ifBlank { "Air date unknown" })
                    Choice("Episode", status, listOf("unwatched", "watched", "skipped"), enabled) { vm.movieAction(MovieRequest(action = "episode", key = title.key, season = episode.season, episode = episode.number, status = it)) }
                    if (status == "watched" || reveal) Muted(episode.overview.ifBlank { "No synopsis available." }, maxLines = Int.MAX_VALUE)
                    else TextButton(onClick = { reveal = true }) { Text("Reveal synopsis (spoilers)") }
                    TextButton(enabled = enabled, onClick = { through = episode }) { Text("Watched through here") }
                }
            }
        }
        item { TextButton(enabled = enabled, onClick = { deleting = true }) { Text("Remove from watchlist", color = lifeColors.bad) } }
        item { MovieCredits() }
    }
    if (deleting) AlertDialog(onDismissRequest = { deleting = false }, title = { Text("Remove ${title.title}?") }, text = { Text("This removes its saved progress too.") }, confirmButton = { TextButton(onClick = { vm.movieAction(MovieRequest(action = "remove", key = title.key)); deleting = false }) { Text("Remove") } }, dismissButton = { TextButton(onClick = { deleting = false }) { Text("Cancel") } })
    through?.let { episode -> AlertDialog(onDismissRequest = { through = null }, title = { Text("Mark through E${episode.number} watched?") }, text = { Text("Applies to this season only. Skipped episodes remain skipped.") }, confirmButton = { TextButton(onClick = { vm.movieAction(MovieRequest(action = "episode", key = title.key, season = episode.season, episode = episode.number, status = "watched", through = true)); through = null }) { Text("Mark watched") } }, dismissButton = { TextButton(onClick = { through = null }) { Text("Cancel") } }) }
}

@Composable private fun MovieCredits() {
    val uri = LocalUriHandler.current
    Column {
        TextButton(onClick = { uri.openUri("https://www.themoviedb.org") }) { Image(painterResource(R.drawable.tmdb_logo), "TMDB", modifier = Modifier.width(154.dp).height(20.dp)) }
        Muted("This product uses the TMDB API but is not endorsed or certified by TMDB.", maxLines = Int.MAX_VALUE)
    }
}
