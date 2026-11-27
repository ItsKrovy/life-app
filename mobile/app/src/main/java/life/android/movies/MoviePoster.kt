package life.android.movies

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import life.android.ui.theme.lifeColors
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

private val imageClient = OkHttpClient.Builder().callTimeout(15, TimeUnit.SECONDS).build()
private val posterCache = object : LruCache<String, Bitmap>(8 * 1024 * 1024) {
    override fun sizeOf(key: String, value: Bitmap) = value.byteCount
}
@Composable fun MoviePoster(path: String, title: String) {
    val bitmap by produceState<Bitmap?>(initialValue = posterCache.get(path), key1 = path) {
        value = posterCache.get(path)
        if (value == null && Regex("^/[a-zA-Z0-9_.-]+$").matches(path)) {
            value = withContext(Dispatchers.IO) {
                runCatching {
                    imageClient.newCall(Request.Builder().url("https://image.tmdb.org/t/p/w185$path").build()).execute().use { response ->
                        if (!response.isSuccessful) null else response.body?.byteStream()?.use { BitmapFactory.decodeStream(it) }
                    }?.also { posterCache.put(path, it) }
                }.getOrNull()
            }
        }
    }
    Box(Modifier.width(74.dp).height(110.dp).clip(RoundedCornerShape(10.dp)).background(lifeColors.elevated), contentAlignment = Alignment.Center) {
        bitmap?.let { Image(it.asImageBitmap(), "${title} плакат", contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize()) }
            ?: Text("FILM", color = lifeColors.muted)
    }
}
