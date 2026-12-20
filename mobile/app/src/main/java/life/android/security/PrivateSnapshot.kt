package life.android.security

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import java.time.Instant
import java.util.TimeZone
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import life.android.data.LifeJson
import life.android.data.MobileSnapshot
import life.android.data.SNAPSHOT_VERSION

/** Run Life's bundled financial calculations without a page, network, storage or native bridge. */
internal class PrivateSnapshot(private val context: Context) {
    private val script by lazy { context.assets.open("private-snapshot.js").bufferedReader().use { it.readText() } }

    suspend fun project(rows: ByteArray): MobileSnapshot = withContext(Dispatchers.Default) {
        val arguments = listOf(rows.decodeToString(throwOnInvalidSequence = true), Instant.now().toString(),
            TimeZone.getDefault().id).joinToString(",") { Json.encodeToString(it) }
        val source = script + "\nJSON.parse(LifeWorkspace.project($arguments))"
        val result = withTimeoutOrNull(20_000) { evaluate(source) } ?: error("Dashboard timeout")
        decodeDashboard(result)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private suspend fun evaluate(source: String) = withContext(Dispatchers.Main.immediate) {
        val engine = WebView(context.applicationContext)
        try {
            with(engine.settings) {
                blockNetworkLoads = true
                allowFileAccess = false
                allowContentAccess = false
                domStorageEnabled = false
                cacheMode = WebSettings.LOAD_NO_CACHE
                javaScriptEnabled = true
            }
            suspendCancellableCoroutine<String> { continuation ->
                engine.webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String) {
                        if (!continuation.isActive || url != "about:blank") return
                        view.evaluateJavascript(source) { result ->
                            if (continuation.isActive) continuation.resume(result ?: "null")
                        }
                    }
                }
                engine.loadUrl("about:blank")
            }
        } finally {
            engine.destroy()
        }
    }
}

internal fun decodeDashboard(json: String): MobileSnapshot =
    LifeJson.decodeFromString<MobileSnapshot>(json).also {
        require(it.ok && it.version == SNAPSHOT_VERSION && it.calendarDate != null)
    }
