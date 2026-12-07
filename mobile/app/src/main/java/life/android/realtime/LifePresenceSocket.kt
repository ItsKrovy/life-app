package life.android.realtime

import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** The Java Pusher SDK requires channel_data for presence, which would let a socket skip user sign-in. */
internal class LifePresenceSocket(
    private val key: String,
    private val cluster: String,
    private val channel: String,
    private val updateChannel: String,
    private val authorize: (String?, String) -> String,
    private val releaseEvent: String,
    private val onRelease: ((Int?) -> Unit)?,
    private val onReady: () -> Unit,
    private val onDisconnected: () -> Unit,
    private val onMessage: (String, String) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var current: WebSocket? = null
    @Volatile private var stopped = false
    private var attempts = 0
    private val reconnect = Runnable { start() }

    @Synchronized fun start() {
        if (stopped || current != null) return
        val request = Request.Builder()
            .url("wss://ws-$cluster.pusher.com/app/$key?protocol=7&client=java-client&version=2.4.4")
            .build()
        val listener = Connection()
        val socket = client.newWebSocket(request, listener)
        current = socket
        main.postDelayed({ if (!listener.ready) end(socket) }, 25_000)
    }

    @Synchronized fun retryOnNetworkAvailable() {
        if (stopped || current != null) return
        main.removeCallbacks(reconnect)
        start()
    }

    @Synchronized fun stop() {
        stopped = true
        main.removeCallbacks(reconnect)
        current?.cancel()
        current = null
    }

    @Synchronized private fun end(socket: WebSocket) {
        if (stopped || current !== socket) return
        current = null
        socket.cancel()
        onDisconnected()
        val delay = minOf(60, 1 shl minOf(attempts++, 6))
        main.postDelayed(reconnect, delay * 1_000L)
    }

    private inner class Connection : WebSocketListener() {
        @Volatile var ready = false
        private var signingSocket: String? = null
        private var eventChannel: String? = null

        override fun onMessage(webSocket: WebSocket, text: String) {
            if (current !== webSocket || text.length > 64 * 1024) return
            try {
                val frame = JSONObject(text)
                val name = frame.getString("event")
                val incomingChannel = frame.optString("channel")
                val raw = frame.optString("data", "{}")
                when {
                    name == "pusher:connection_established" -> {
                        val id = JSONObject(raw).getString("socket_id")
                        check(signingSocket == null && !ready)
                        signingSocket = id
                        if (onRelease != null) send(webSocket, "pusher:subscribe", JSONObject().put("channel", updateChannel))
                        val signature = JSONObject(authorize(null, id))
                        val device = JSONObject(signature.getString("user_data")).getString("id")
                        check(device.matches(Regex("[0-9a-f-]{36}")))
                        eventChannel = "$channel-$device"
                        send(webSocket, "pusher:signin", signature)
                    }
                    name == "pusher:signin_success" -> {
                        val id = checkNotNull(signingSocket)
                        signingSocket = null
                        val authorizedChannel = checkNotNull(eventChannel)
                        val signature = JSONObject(authorize(authorizedChannel, id)).getString("auth")
                        send(webSocket, "pusher:subscribe", JSONObject().put("channel", authorizedChannel).put("auth", signature))
                    }
                    name == "pusher:ping" -> send(webSocket, "pusher:pong", JSONObject())
                    name == "pusher:error" -> end(webSocket)
                    name == "pusher_internal:subscription_succeeded" && incomingChannel == eventChannel -> {
                        synchronized(this@LifePresenceSocket) {
                            if (current !== webSocket || ready) return
                            ready = true
                            attempts = 0
                            onReady()
                        }
                    }
                    name == "pusher_internal:subscription_succeeded" && incomingChannel == updateChannel -> {
                        main.post { if (current === webSocket) onRelease?.invoke(null) }
                    }
                    name == releaseEvent && incomingChannel == updateChannel -> {
                        val version = JSONObject(raw).opt("versionCode") as? Int
                        if (version != null) main.post { if (current === webSocket) onRelease?.invoke(version) }
                    }
                    ready && incomingChannel == eventChannel -> onMessage(name, raw)
                }
            } catch (_: Exception) {
                end(webSocket)
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = end(webSocket)
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = end(webSocket)

        private fun send(socket: WebSocket, event: String, data: JSONObject) {
            if (current === socket && !socket.send(JSONObject().put("event", event).put("data", data).toString())) {
                end(socket)
            }
        }
    }

    companion object {
        private val client = OkHttpClient.Builder().pingInterval(25, TimeUnit.SECONDS).build()
    }
}
