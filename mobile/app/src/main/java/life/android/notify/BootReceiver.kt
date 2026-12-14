package life.android.notify

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import life.android.BuildConfig
import life.android.LifeApp
import life.android.work.SecurityMaintenanceWorker

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action !in setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
                Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED,
                android.app.AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED)) return
        val app = context.applicationContext as? LifeApp ?: return
        val container = app.container
        if (container.secrets.hasSecret()) {
            val snapshot = container.cache.load()
            container.billReminders.reconcile(snapshot)
            container.steamReminders.reconcile(snapshot?.steamWishlist)
            container.electricityReminders.reconcile(snapshot?.electricity)
        }
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            // Start during the broadcast while the foreground-service exemption applies.
            if (container.canRestoreSession()) {
                SecurityMaintenanceWorker.enqueue(app)
                ListenService.start(app)
            } else if (!BuildConfig.SECURITY_V2 && container.prefs.keepListening && container.secrets.hasSecret()) {
                ListenService.start(app)
            }
        }
    }
}
