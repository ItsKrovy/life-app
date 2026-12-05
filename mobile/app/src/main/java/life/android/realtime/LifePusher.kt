package life.android.realtime

import android.os.Handler
import android.os.Looper
import com.pusher.client.AuthorizationFailureException
import com.pusher.client.ChannelAuthorizer
import com.pusher.client.Pusher
import com.pusher.client.PusherOptions
import com.pusher.client.channel.ChannelEventListener
import com.pusher.client.channel.PusherEvent
import com.pusher.client.channel.PrivateChannelEventListener
import com.pusher.client.connection.ConnectionEventListener
import com.pusher.client.connection.ConnectionState
import com.pusher.client.connection.ConnectionStateChange
import life.android.data.RealtimeConfig
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicReference

class LifePusher(
    private val authorize: (String, String) -> String,
    private val onEvent: (String) -> Unit,
    private val onRefreshBalance: (String) -> Unit,
    private val onState: (Boolean) -> Unit,
    private val onError: (String) -> Unit,
    private val onDocumentChanged: (String) -> Unit,
    private val onSubscribed: () -> Unit,
    private val releaseEvent: String,
    private val onRelease: ((Int?) -> Unit)? = null,
) {
    private val current = AtomicReference<Pusher?>(null)
    private val main = Handler(Looper.getMainLooper())
    private var boundChannel: String? = null
    private var boundEvent: String? = null
    private var boundRefresh: String? = null
    private var boundKey: String? = null
    private var boundCluster: String? = null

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
        if (key.isEmpty() || cluster.isEmpty() || channelName !in supportedChannels) {
            disconnect()
            emitState(false)
            return
        }
        val existing = current.get()
        if (existing != null &&
            boundChannel == channelName &&
            boundEvent == eventName &&
            boundRefresh == refreshName && boundKey == key && boundCluster == cluster
        ) {
            return
        }
        disconnect()
        try {
            val options = PusherOptions().apply {
                setCluster(cluster)
                setUseTLS(true)
                if (channelName == privateChannel) {
                    setChannelAuthorizer(ChannelAuthorizer { channel, socket ->
                        if (channel != privateChannel) throw AuthorizationFailureException("Invalid realtime channel")
                        try {
                            authorize(channel, socket)
                        } catch (e: Exception) {
                            throw AuthorizationFailureException("Realtime authorization failed", e)
                        }
                    })
                }
            }
            val pusher = Pusher(key, options)
            current.set(pusher)
            boundChannel = channelName
            boundEvent = eventName
            boundRefresh = refreshName
            boundKey = key
            boundCluster = cluster
            pusher.connect(object : ConnectionEventListener {
                override fun onConnectionStateChange(change: ConnectionStateChange) {
                    if (current.get() !== pusher) return
                    if (change.currentState != ConnectionState.CONNECTED) emitState(false)
                }

                override fun onError(message: String?, code: String?, e: Exception?) {
                    if (current.get() !== pusher) return
                    emitError(message ?: e?.message ?: "Pusher error")
                    emitState(false)
                }
            }, ConnectionState.ALL)
            val listener = object : PrivateChannelEventListener {
                override fun onSubscriptionSucceeded(channelName: String) {
                    if (current.get() !== pusher) return
                    emitState(true)
                    onSubscribed()
                }

                override fun onAuthenticationFailure(message: String?, e: Exception?) {
                    main.post {
                        if (current.get() !== pusher) return@post
                        disconnect()
                        onError("Realtime subscription was declined")
                    }
                }

                override fun onEvent(event: PusherEvent) {
                    if (current.get() !== pusher) return
                    when (event.eventName) {
                        eventName -> event.data?.let(onEvent)
                        refreshName -> event.data?.let(onRefreshBalance)
                        "document-changed" -> event.data?.let(onDocumentChanged)
                    }
                }
            }
            val events = arrayOf(eventName, refreshName, "document-changed")
            if (channelName == privateChannel) pusher.subscribePrivate(channelName, listener, *events)
            else pusher.subscribe(channelName, listener, *events)
            if (onRelease != null && channelName != updateChannel) {
                pusher.subscribe(updateChannel, object : ChannelEventListener {
                    override fun onSubscriptionSucceeded(channelName: String) {
                        main.post { if (current.get() === pusher) onRelease.invoke(null) }
                    }

                    override fun onEvent(event: PusherEvent) {
                        if (current.get() !== pusher) return
                        val version = runCatching { JSONObject(event.data).opt("versionCode") as? Int }.getOrNull()
                        if (version != null) main.post { if (current.get() === pusher) onRelease.invoke(version) }
                    }
                }, releaseEvent)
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
            if (onRelease != null && boundChannel != updateChannel) runCatching { pusher.unsubscribe(updateChannel) }
            runCatching { pusher.unsubscribe(boundChannel ?: "spend") }
            runCatching { pusher.disconnect() }
        }
        boundChannel = null
        boundEvent = null
        boundRefresh = null
        boundKey = null
        boundCluster = null
        emitState(false)
    }

    private fun emitState(connected: Boolean) {
        main.post { onState(connected) }
    }

    companion object {
        private const val updateChannel = "android-updates"
        private const val privateChannel = "private-life-documents"
        private val supportedChannels = setOf("spend", privateChannel)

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
