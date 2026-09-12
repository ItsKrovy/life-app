package life.android.notify

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import life.android.LifeApp

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val app = context.applicationContext as? LifeApp ?: return
        val container = app.container
        // Start while still handling the broadcast — delaying loses the FGS exemption.
        if (container.prefs.keepListening && container.secrets.hasSecret()) {
            ListenService.start(app)
        }
    }
}
