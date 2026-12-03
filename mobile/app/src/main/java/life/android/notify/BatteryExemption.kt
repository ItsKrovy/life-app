package life.android.notify

import android.content.Context
import android.os.PowerManager

object BatteryExemption {
    fun isUnrestricted(context: Context): Boolean {
        val power = context.getSystemService(PowerManager::class.java) ?: return false
        return power.isIgnoringBatteryOptimizations(context.packageName)
    }

}
