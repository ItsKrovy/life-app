package life.android.data

import android.content.Context
import life.android.sms.SmsSenderFilter

class PrefsStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("life_prefs", Context.MODE_PRIVATE)

    var financeEmailRequest: String?
        get() = prefs.getString("finance_email_request_v1", null)
        set(value) { prefs.edit().putString("finance_email_request_v1", value).commit() }

    var financeEmailReportId: String?
        get() = prefs.getString("finance_email_report_id_v1", null)
        set(value) { prefs.edit().putString("finance_email_report_id_v1", value).commit() }

    var baseUrl: String
        get() = prefs.getString(BASE_URL, DEFAULT_BASE_URL)?.trim()?.ifEmpty { DEFAULT_BASE_URL } ?: DEFAULT_BASE_URL
        set(value) {
            prefs.edit().putString(BASE_URL, value.trim().trimEnd('/')).apply()
        }

    var betPauseAction: Int
        get() = prefs.getInt("bet_pause_action", 0)
        set(value) { prefs.edit().putInt("bet_pause_action", value).apply() }

    var betPauseContact: String
        get() = prefs.getString("bet_pause_contact", "").orEmpty()
        set(value) { prefs.edit().putString("bet_pause_contact", value).apply() }

    var quietBetting: Boolean
        get() = prefs.getBoolean("quiet_betting", false)
        set(value) { prefs.edit().putBoolean("quiet_betting", value).apply() }

    var betPauseCheckIns: String
        get() = prefs.getString("bet_pause_check_ins", "").orEmpty()
        set(value) { prefs.edit().putString("bet_pause_check_ins", value).apply() }

    var notificationsEnabled: Boolean
        get() = prefs.getBoolean(NOTIFS, true)
        set(value) {
            prefs.edit().putBoolean(NOTIFS, value).apply()
        }

    var billRemindersEnabled: Boolean
        get() = prefs.getBoolean("bill_reminders", true)
        set(value) { prefs.edit().putBoolean("bill_reminders", value).apply() }

    var keepListening: Boolean
        get() = prefs.getBoolean(LISTEN, true)
        set(value) {
            prefs.edit().putBoolean(LISTEN, value).apply()
        }

    var quickCommandsEnabled: Boolean
        get() = prefs.getBoolean("quick_commands", false)
        set(value) { prefs.edit().putBoolean("quick_commands", value).apply() }

    var quickCommandsOnLockScreen: Boolean
        get() = prefs.getBoolean("quick_commands_lock_screen", false)
        set(value) { prefs.edit().putBoolean("quick_commands_lock_screen", value).apply() }

    var systemMessageNotifications: Boolean
        get() = prefs.getBoolean("system_message_notifications", true)
        set(value) { prefs.edit().putBoolean("system_message_notifications", value).apply() }

    var darkTheme: Boolean
        get() = prefs.getBoolean(DARK, true)
        set(value) {
            prefs.edit().putBoolean(DARK, value).apply()
        }

    var smsSubmitEnabled: Boolean
        get() = prefs.getBoolean(SMS_SUBMIT, false)
        set(value) {
            prefs.edit().putBoolean(SMS_SUBMIT, value).apply()
        }

    // Keep SMS upload consent on this device; remote settings cannot widen it.
    var smsAllowedSenders: String
        get() = prefs.getString(SMS_ALLOWED_SENDERS, SmsSenderFilter.DEFAULT_SENDERS)
            ?: SmsSenderFilter.DEFAULT_SENDERS
        set(value) {
            prefs.edit().putString(SMS_ALLOWED_SENDERS, value.trim()).apply()
        }

    private companion object {
        const val BASE_URL = "base_url"
        const val NOTIFS = "notifications"
        const val LISTEN = "keep_listening"
        const val DARK = "dark_theme"
        const val SMS_SUBMIT = "sms_submit"
        const val SMS_ALLOWED_SENDERS = "sms_allowed_senders"
    }
}
