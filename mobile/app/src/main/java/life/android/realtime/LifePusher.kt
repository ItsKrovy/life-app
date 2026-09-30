package life.android.realtime

import android.os.Handler
import android.os.Looper
import com.pusher.client.Pusher
import com.pusher.client.PusherOptions
import com.pusher.client.channel.PusherEvent
import com.pusher.client.connection.ConnectionEventListener
import com.pusher.client.connection.ConnectionState
import com.pusher.client.connection.ConnectionStateChange
import life.android.data.RealtimeConfig
import java.util.concurrent.atomic.AtomicReference

class LifePusher(
    private val onDocumentChanged: () -> Unit = {},
    private val onEvent: (String) -> Unit,
    private val onRefreshBalance: (String) -> Unit,
    private val onState: (Boolean) -> Unit,
    private val onError: (String) -> Unit,
) {
    private val current = AtomicReference<Pusher?>(null)
    private val main = Handler(Looper.getMainLooper())
    private var boundChannel: String? = null
    private var boundEvent: String? = null
    private var boundRefresh: String? = null

    @Synchronized
    fun connect(config: RealtimeConfig) {
        if (!config.enabled) {
            disconnect()
            emitState(false)
            return
        }
        val key = cleanToken(config.key)
        val cluster = cleanToken(config.cluster)
        val channelName = config.channel.trim().ifEmpty { "spend" }
        val eventName = config.event.trim().ifEmpty { "expense-added" }
        val refreshName = config.refreshEvent.trim().ifEmpty { "refresh-balance" }
        if (key.isEmpty() || cluster.isEmpty()) {
            disconnect()
            emitState(false)
            return
        }
        val existing = current.get()
        if (existing != null &&
            boundChannel == channelName &&
            boundEvent == eventName &&
            boundRefresh == refreshName
        ) {
            return
        }
        disconnect()
        try {
            val options = PusherOptions().apply {
                setCluster(cluster)
                setUseTLS(true)
            }
            val pusher = Pusher(key, options)
            current.set(pusher)
            boundChannel = channelName
            boundEvent = eventName
            boundRefresh = refreshName
            pusher.connect(object : ConnectionEventListener {
                override fun onConnectionStateChange(change: ConnectionStateChange) {
                    emitState(change.currentState == ConnectionState.CONNECTED)
                }

                override fun onError(message: String?, code: String?, e: Exception?) {
                    emitError(message ?: e?.message ?: "Pusher error")
                    emitState(false)
                }
            }, ConnectionState.ALL)
            val channel = pusher.subscribe(channelName)
            channel.bind("document-changed") { _: PusherEvent -> onDocumentChanged() }
            channel.bind(eventName) { event: PusherEvent ->
                val data = event.data ?: return@bind
                onEvent(data)
            }
            channel.bind(refreshName) { event: PusherEvent ->
                val data = event.data ?: return@bind
                onRefreshBalance(data)
            }
        } catch (t: Throwable) {
            disconnect()
            emitError(t.message ?: "Pusher error")
            emitState(false)
        }
    }

    @Synchronized
    fun disconnect() {
        current.getAndSet(null)?.let { pusher ->
            runCatching { pusher.unsubscribe(boundChannel ?: "spend") }
            runCatching { pusher.disconnect() }
        }
        boundChannel = null
        boundEvent = null
        boundRefresh = null
        emitState(false)
    }

    private fun emitState(connected: Boolean) {
        main.post { onState(connected) }
    }

    companion object {
        internal fun cleanToken(value: String?): String {
            var token = value?.trim().orEmpty()
            if (token.length >= 2) {
                val quote = token.first()
                if ((quote == '"' || quote == '\'') && token.last() == quote) {
                    token = token.substring(1, token.lastIndex).trim()
                }
            }
            return token
        }
    }

    private fun emitError(message: String) {
        main.post { onError(message) }
    }
}
