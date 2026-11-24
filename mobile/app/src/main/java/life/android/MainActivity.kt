package life.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.google.firebase.appdistribution.FirebaseAppDistribution
import kotlinx.coroutines.launch
import life.android.ui.LifeRoot
import life.android.ui.LifeViewModel

class MainActivity : ComponentActivity() {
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
        handleIntent(intent)
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.RESUMED) {
                vm.onResume()
            }
        }
        setContent { LifeRoot(vm) }
    }

    override fun onResume() {
        super.onResume()
        if (BuildConfig.FLAVOR == "firebase") {
            FirebaseAppDistribution.getInstance().updateIfNewReleaseAvailable()
        }
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: android.content.Intent?) {
        when (intent?.getStringExtra("open")) {
            "activity" -> vm.openTab("activity")
            "spend" -> vm.openTab("spend")
            "wishlist" -> vm.showSteamWishlist()
            "korean" -> vm.openKorean()
            "fasting" -> vm.openTab("fasting")
        }
    }
}
