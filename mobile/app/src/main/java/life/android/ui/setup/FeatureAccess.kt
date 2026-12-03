package life.android.ui.setup

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import life.android.data.SmsSubmitter.CredentialStatus
import life.android.notify.BatteryExemption
import life.android.notify.BillReminders
import life.android.notify.ExpenseNotifier
import life.android.quickcommand.SystemMessageNotifier

internal data class FeatureAccess(
    val receiveSms: Boolean,
    val readSms: Boolean,
    val notificationPermission: Boolean,
    val notifications: Boolean,
    val dashboard: Boolean,
    val bills: Boolean,
    val inbox: Boolean,
    val exactAlarms: Boolean,
    val unrestricted: Boolean,
) {
    companion object {
        fun read(context: Context): FeatureAccess {
            val manager = NotificationManagerCompat.from(context)
            fun channel(id: String) = manager.getNotificationChannel(id)?.importance != NotificationManager.IMPORTANCE_NONE
            val permission = Build.VERSION.SDK_INT < 33 || granted(context, Manifest.permission.POST_NOTIFICATIONS)
            val notifications = permission && manager.areNotificationsEnabled()
            return FeatureAccess(
                receiveSms = granted(context, Manifest.permission.RECEIVE_SMS),
                readSms = granted(context, Manifest.permission.READ_SMS),
                notificationPermission = permission,
                notifications = notifications,
                dashboard = notifications && channel(ExpenseNotifier.CHANNEL_LISTEN),
                bills = notifications && channel(BillReminders.CHANNEL),
                inbox = notifications && channel(SystemMessageNotifier.CHANNEL_ID),
                exactAlarms = Build.VERSION.SDK_INT < 31 ||
                    context.getSystemService(AlarmManager::class.java).canScheduleExactAlarms(),
                unrestricted = BatteryExemption.isUnrestricted(context),
            )
        }

        private fun granted(context: Context, permission: String) =
            ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
    }
}

internal enum class SmsRelayStatus(val label: String) {
    Disabled("Унтраалттай"),
    MissingReceive("SMS хүлээн авах зөвшөөрөл дутуу"),
    MissingRead("Шинэ SMS дамжуулах боломжтой ч үлдэгдэл шинэчлэх зөвшөөрөл дутуу"),
    MissingCredential("SMS нууц түлхүүр дутуу"),
    MissingSenders("Зөвшөөрсөн илгээгч дутуу"),
    Rejected("Сервер SMS нууц түлхүүрийг хүлээн авсангүй"),
    Unavailable("Сервертэй холбогдох боломжгүй"),
    Unverified("SMS нууц түлхүүр баталгаажаагүй"),
    Checking("SMS нууц түлхүүрийг шалгаж байна…"),
    Operational("Ажиллахад бэлэн");
}

internal fun smsStatus(
    enabled: Boolean,
    saved: Boolean,
    validSenders: Boolean,
    connected: Boolean,
    access: FeatureAccess,
    credential: CredentialStatus,
    balanceEnabled: Boolean,
): SmsRelayStatus = when {
    !enabled -> SmsRelayStatus.Disabled
    !access.receiveSms -> SmsRelayStatus.MissingReceive
    !saved -> SmsRelayStatus.MissingCredential
    !validSenders -> SmsRelayStatus.MissingSenders
    credential == CredentialStatus.Rejected -> SmsRelayStatus.Rejected
    credential == CredentialStatus.Unavailable -> SmsRelayStatus.Unavailable
    credential == CredentialStatus.Checking -> SmsRelayStatus.Checking
    !connected -> SmsRelayStatus.Unavailable
    credential != CredentialStatus.Valid -> SmsRelayStatus.Unverified
    balanceEnabled && !access.readSms -> SmsRelayStatus.MissingRead
    else -> SmsRelayStatus.Operational
}
