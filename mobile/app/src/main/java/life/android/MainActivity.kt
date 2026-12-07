package life.android

import android.os.Bundle
import android.os.SystemClock
import android.net.ConnectivityManager
import android.net.Network
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.getValue
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import life.android.ui.LifeRoot
import life.android.ui.LifeViewModel
import life.android.security.SecurityGate
import life.android.security.SecuritySession
import life.android.security.SecurityState

class MainActivity : ComponentActivity() {
    private val container get() = (application as LifeApp).container
    private val updates get() = container.updates
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) { container.networkAvailable() }
    }
    private val vm: LifeViewModel by viewModels {
        object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                return LifeViewModel((application as LifeApp).container) as T
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (BuildConfig.SECURITY_V2) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        handleIntent(intent)
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.RESUMED) {
                if (BuildConfig.SECURITY_V2) {
                    container.security.restore()
                    checkSession()
                }
                if (!BuildConfig.SECURITY_V2 || container.security.state.value is SecurityState.Active) vm.onResume()
                if (BuildConfig.SECURITY_V2) {
                    container.security.state.collectLatest { state ->
                        if (state is SecurityState.Active) {
                            delay(SecuritySession.renewalDelay(state.expiresAt, SystemClock.elapsedRealtime()))
                            checkSession()
                        }
                    }
                }
            }
        }
        setContent {
            if (BuildConfig.SECURITY_V2) {
                val state by container.security.state.collectAsStateWithLifecycle()
                val active = state as? SecurityState.Active
                if (active == null) SecurityGate(this, container.security, state)
                else LifeRoot(vm)
            } else LifeRoot(vm)
        }
    }

    private fun checkSession() {
        container.checkSession()
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        if (BuildConfig.SECURITY_V2) getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        updates.foregroundChanged(true)
    }

    override fun onStop() {
        super.onStop()
        if (BuildConfig.SECURITY_V2) getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
        if (!isChangingConfigurations) updates.foregroundChanged(false)
    }

    private fun handleIntent(intent: android.content.Intent?) {
        when (intent?.getStringExtra("open")) {
            "activity" -> vm.openTab("activity")
            "spend" -> vm.openTab("spend")
            "wishlist" -> vm.showSteamWishlist()
            "settings" -> vm.openTab("settings")
            "quick-commands" -> vm.openTab("quick-commands")
            "life-inbox" -> vm.openLifeInbox(intent.getStringExtra("messageId"))
        }
    }
}
