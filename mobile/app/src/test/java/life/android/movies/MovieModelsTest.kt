package life.android.movies

import life.android.data.LifeJson
import org.junit.Assert.*
import org.junit.Test

class MovieModelsTest {
    @Test fun decodesSharedWatchlistAndPreservesSkippedEpisodes() {
        val response = LifeJson.decodeFromString(MovieResult.serializer(), """
            {"ok":true,"data":{"updatedAt":"2026-10-07T12:00:00.000Z","items":[
              {"id":10,"mediaType":"tv","title":"Series","status":"watching","notes":"24:30",
               "currentSeason":2,"episodes":{"1:1":"watched","1:2":"skipped"},
               "seasons":[{"number":1,"name":"Season 1","episodeCount":10}]}
            ]}}
        """.trimIndent())
        assertTrue(response.ok)
        val title = response.data!!.items.single()
        assertEquals("tv:10", title.key)
        assertEquals("skipped", title.episodes["1:2"])
        assertEquals(2, title.currentSeason)
        assertEquals("24:30", title.notes)
        assertEquals("", title.posterPath)
    }
    @Test fun episodeRequestUsesServerContract() {
        val op = MovieRequest(action = "episode", key = "tv:10", season = 2, episode = 3, status = "watched", through = true)
        val encoded = LifeJson.encodeToString(MovieRequest.serializer(), op)
        assertTrue(encoded.contains("\"through\":true"))
        assertTrue(encoded.contains("\"season\":2"))
        assertFalse(encoded.contains("\"title\":null"))
        assertEquals(op, LifeJson.decodeFromString(MovieRequest.serializer(), encoded))
    }
}
