package life.android.notify

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import life.android.LifeApp

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action !in setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
                Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED,
                android.app.AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED)) return
        val app = context.applicationContext as? LifeApp ?: return
        val container = app.container
        if (container.secrets.hasSecret()) {
            container.billReminders.reconcile(container.cache.load())
            if (container.prefs.billRemindersEnabled || container.prefs.keepListening) life.android.work.RefreshWorker.schedule(context)
        }
        // Start while still handling the broadcast — delaying loses the FGS exemption.
        if (action in setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED) && container.prefs.keepListening && container.secrets.hasSecret()) {
            ListenService.start(app)
        }
    }
}
