package life.android.movies

import kotlinx.serialization.Serializable

@Serializable data class MovieSeason(val number: Int = 0, val name: String = "", val episodeCount: Int = 0)
@Serializable data class MovieTitle(
    val id: Int = 0, val mediaType: String = "movie", val title: String = "", val overview: String = "",
    val posterPath: String = "", val year: String = "", val seasons: List<MovieSeason> = emptyList(), val episodeCount: Int = 0,
    val status: String = "planning", val notes: String = "", val addedAt: String = "",
    val episodes: Map<String, String> = emptyMap(), val currentSeason: Int = 1,
) { val key: String get() = "$mediaType:$id" }
@Serializable data class MovieEpisode(
    val id: Int = 0, val season: Int = 0, val number: Int = 0, val name: String = "",
    val overview: String = "", val stillPath: String = "", val airDate: String = "",
) { val key: String get() = "$season:$number" }
@Serializable data class MovieData(val updatedAt: String = "", val items: List<MovieTitle> = emptyList())
@Serializable data class MovieRequest(
    val action: String = "read", val updatedAt: String = "", val key: String? = null,
    val query: String? = null, val id: Int? = null, val mediaType: String? = null, val title: MovieTitle? = null,
    val direction: Int? = null, val status: String? = null, val notes: String? = null,
    val currentSeason: Int? = null, val season: Int? = null, val episode: Int? = null, val through: Boolean = false,
)
@Serializable data class MovieResult(
    val ok: Boolean = false, val error: String? = null, val data: MovieData? = null,
    val titles: List<MovieTitle>? = null, val title: MovieTitle? = null, val episodes: List<MovieEpisode>? = null,
)
data class MovieState(val data: MovieData = MovieData(), val busy: Boolean = false, val loaded: Boolean = false, val error: String? = null, val needsRefresh: Boolean = false)
val movieStatuses = listOf("planning", "watching", "paused", "dropped", "completed")
