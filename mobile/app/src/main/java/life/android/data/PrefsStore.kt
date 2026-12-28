package life.android.data

import android.content.Context
import life.android.BuildConfig
import life.android.sms.SmsSenderFilter

class PrefsStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("life_prefs", Context.MODE_PRIVATE)

    init {
        if (!prefs.contains(SMS_ALLOWED_SENDERS)) {
            val existing = prefs.contains("onboarding_version") || prefs.contains(SMS_SUBMIT) ||
                prefs.contains("sms_balance_refresh")
            prefs.edit().putString(SMS_ALLOWED_SENDERS, SmsSenderFilter.initialSenders(existing)).apply()
        }
    }

    internal fun initializeOnboarding(existingCredentials: Boolean, balancePermission: Boolean) {
        if (prefs.contains("onboarding_version")) return
        val initial = OnboardingState.initial(existingCredentials)
        prefs.edit().apply {
            writeOnboarding(initial)
            putBoolean("sms_balance_refresh", existingCredentials && balancePermission)
            if (!existingCredentials) {
                for (key in listOf(NOTIFS, LISTEN, "bill_reminders", "system_message_notifications")) {
                    if (!prefs.contains(key)) putBoolean(key, false)
                }
            }
        }.commit()
    }

    internal var onboarding: OnboardingState
        get() = OnboardingState(
            SetupStep.entries.firstOrNull { it.name == prefs.getString("onboarding_step", null) },
            SetupStep.entries.filterTo(mutableSetOf()) {
                it.name in prefs.getStringSet("onboarding_skipped", emptySet()).orEmpty()
            },
        )
        set(value) { prefs.edit().apply { writeOnboarding(value) }.commit() }

    private fun android.content.SharedPreferences.Editor.writeOnboarding(value: OnboardingState) {
        putInt("onboarding_version", OnboardingState.VERSION)
        putString("onboarding_step", value.step?.name)
        putStringSet("onboarding_skipped", value.skipped.mapTo(mutableSetOf()) { it.name })
    }

    internal fun permissionDenied(permission: String) = prefs.getBoolean("denied:$permission", false)

    internal fun recordPermission(permission: String, granted: Boolean) {
        prefs.edit().putBoolean("denied:$permission", !granted).apply()
    }

    internal var lastSmsSubmission: Long
        get() = prefs.getLong("last_sms_submission", 0L)
        set(value) { prefs.edit().putLong("last_sms_submission", value).apply() }

    var financeEmailRequest: String?
        get() = prefs.getString("finance_email_request_v1", null)
        set(value) { prefs.edit().putString("finance_email_request_v1", value).commit() }

    var financeEmailReportId: String?
        get() = prefs.getString("finance_email_report_id_v1", null)
        set(value) { prefs.edit().putString("finance_email_report_id_v1", value).commit() }

    var baseUrl: String
        get() = if (BuildConfig.SECURITY_V2) BuildConfig.SECURITY_V2_HUB
        else prefs.getString(BASE_URL, DEFAULT_BASE_URL)?.trim()?.ifEmpty { DEFAULT_BASE_URL } ?: DEFAULT_BASE_URL
        set(value) {
            if (BuildConfig.SECURITY_V2) return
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

    internal val smsCaptureId: String
        @Synchronized get() {
            prefs.getString("sms_capture", null)?.let { return it }
            val id = java.util.UUID.randomUUID().toString()
            check(prefs.edit().putString("sms_capture", id).commit())
            return id
        }

    internal var smsEnrollment: String?
        get() = prefs.getString("sms_enrollment", null)
        @Synchronized set(value) {
            check(prefs.edit().putString("sms_enrollment", value).commit())
        }

    @Synchronized
    internal fun endSmsEnrollment() {
        check(prefs.edit().putBoolean(SMS_SUBMIT, false).remove("sms_enrollment")
            .putString("sms_capture", java.util.UUID.randomUUID().toString()).commit())
    }

    var smsSubmitEnabled: Boolean
        get() = prefs.getBoolean(SMS_SUBMIT, false)
        set(value) {
            prefs.edit().putBoolean(SMS_SUBMIT, value).apply()
        }

    var smsBalanceEnabled: Boolean
        get() = prefs.getBoolean("sms_balance_refresh", false)
        set(value) { prefs.edit().putBoolean("sms_balance_refresh", value).apply() }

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
