package life.android.notify

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.view.View
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import life.android.MainActivity
import life.android.R
import life.android.data.LiveStatus
import life.android.data.MobileSnapshot
import life.android.data.NotifyBoard
import life.android.data.NotifyCopy
import life.android.data.NotifyTone
import life.android.data.PrefsStore
import life.android.fasting.FastingSnapshot
import life.android.quickcommand.QuickCommandReceiver
import life.android.quickcommand.QuickCommandRepository

class ExpenseNotifier(
    private val context: Context,
    private val prefs: PrefsStore,
    private val fastingSnapshot: (() -> FastingSnapshot?)? = null,
    private val quickCommands: QuickCommandRepository? = null,
) {
    private data class Dashboard(
        val board: NotifyBoard?,
        val hiddenFasting: Boolean,
        val publicHeater: String?,
        val replyToken: String?,
        val feedback: String?,
        val showReplyWhileLocked: Boolean,
    )

    private var lastDashboard: Dashboard? = null

    init {
        ensureChannels()
        // Retire expense cards left by earlier versions; the live totals card
        // is now the only system notification updated by expense ingestion.
        runCatching {
            val manager = context.getSystemService(NotificationManager::class.java)
            manager?.activeNotifications
                ?.filter { it.notification.channelId == CHANNEL_EXPENSES }
                ?.forEach { manager.cancel(it.tag, it.id) }
        }
    }

    fun listenNotification(
        snapshot: MobileSnapshot? = null,
        @Suppress("UNUSED_PARAMETER")
        live: LiveStatus? = null,
    ): Notification = render(dashboard(snapshot))

    private fun dashboard(snapshot: MobileSnapshot?): Dashboard {
        val current = snapshot?.let {
            if (fastingSnapshot != null) it.copy(fasting = fastingSnapshot.invoke()) else it
        }
        val replyToken = quickCommands?.dashboardReplyToken()
        return Dashboard(
            current?.let { NotifyCopy.dashboard(it) },
            current?.fasting?.let { it.active != null && !it.settings.lockScreenDetails } == true,
            current?.heater?.status(), replyToken, quickCommands?.dashboardFeedback(),
            replyToken != null && prefs.quickCommandsOnLockScreen && Build.VERSION.SDK_INT >= 31,
        )
    }

    private fun render(dashboard: Dashboard): Notification {
        val hasCommandContent = dashboard.replyToken != null || dashboard.feedback != null
        val whenLocked = if (dashboard.showReplyWhileLocked) dashboard.replyToken else null
        val notification = build(
            channel = CHANNEL_LISTEN,
            board = dashboard.board,
            pending = openActivity("home"),
            ongoing = true,
            silent = true,
            token = dashboard.replyToken,
            quickFeedback = dashboard.feedback,
        )
        if (hasCommandContent || dashboard.hiddenFasting) {
            notification.visibility = Notification.VISIBILITY_PRIVATE
            notification.publicVersion = build(
                channel = CHANNEL_LISTEN,
                board = if (hasCommandContent) null else dashboard.board?.copy(heater = dashboard.publicHeater),
                pending = openActivity("home"),
                ongoing = true,
                silent = true,
                token = whenLocked,
            )
        }
        return notification
    }

    @Synchronized
    @SuppressLint("MissingPermission")
    fun updateListen(snapshot: MobileSnapshot?, @Suppress("UNUSED_PARAMETER") live: LiveStatus?) {
        val notifications = NotificationManagerCompat.from(context)
        if (!prefs.keepListening || !canPost() || !notifications.areNotificationsEnabled() ||
            notifications.getNotificationChannel(CHANNEL_LISTEN)?.importance == NotificationManager.IMPORTANCE_NONE) {
            lastDashboard = null
            return
        }
        val dashboard = dashboard(snapshot)
        if (dashboard == lastDashboard) return
        runCatching {
            notifications.notify(LISTEN_ID, render(dashboard))
            lastDashboard = dashboard
        }
    }

    fun canPost(): Boolean {
        return NotificationManagerCompat.from(context).areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED)
    }

    private fun smallIcon(board: NotifyBoard?): androidx.core.graphics.drawable.IconCompat? {
        if (board == null) return null
        return try {
            androidx.core.graphics.drawable.IconCompat.createWithBitmap(
                StatusIcon.render(board.todayTotal, board.currency),
            )
        } catch (_: Throwable) {
            null
        }
    }

    private fun repostPending(): PendingIntent {
        val intent = Intent(context, ListenService::class.java).apply {
            action = ListenService.ACTION_REPOST
        }
        return PendingIntent.getService(
            context,
            ListenService.ACTION_REPOST.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun build(
        channel: String,
        board: NotifyBoard?,
        pending: PendingIntent,
        ongoing: Boolean,
        silent: Boolean,
        token: String? = null,
        quickFeedback: String? = null,
    ): Notification {
        val spent = board?.spent ?: context.getString(R.string.listen_title)
        val tracking = context.getString(R.string.notify_tracking_disabled).takeIf { board?.trackingDisabled == true }
        val feedback = quickFeedback ?: token?.let { context.getString(R.string.quick_command_hint) }
        val line = tracking ?: board?.nextBill ?: board?.delta ?: feedback ?: context.getString(R.string.listen_text)
        val color = if (board?.overspend == true) {
            ContextCompat.getColor(context, R.color.notify_bad)
        } else {
            ContextCompat.getColor(context, R.color.notify_good)
        }
        val icon = smallIcon(board)
        val builder = NotificationCompat.Builder(context, channel)
            .setContentTitle(spent)
            .setContentText(line)
            .setContentIntent(pending)
            .setColor(color)
            .setOngoing(ongoing)
            .setSilent(silent)
            .setAutoCancel(!ongoing)
            .setOnlyAlertOnce(true)
            .setPriority(if (ongoing) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_HIGH)
            .setCategory(if (ongoing) NotificationCompat.CATEGORY_SERVICE else NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setShowWhen(true)
            .setWhen(System.currentTimeMillis())
        if (icon != null) builder.setSmallIcon(icon) else builder.setSmallIcon(R.drawable.ic_stat_life)
        if (ongoing) builder.setDeleteIntent(repostPending())
        if (token != null) builder.addAction(QuickCommandReceiver.replyAction(context, token))
        builder.setAllowSystemGeneratedContextualActions(false)
        if (board != null) {
            try {
                builder
                    .setStyle(NotificationCompat.DecoratedCustomViewStyle())
                    .setCustomContentView(compactViews(board, peek = false))
                    .setCustomBigContentView(expandedViews(board, feedback))
                    .setCustomHeadsUpContentView(compactViews(board, peek = true))
            } catch (_: Throwable) {
                builder.setStyle(
                    NotificationCompat.BigTextStyle().bigText(plainBody(board, feedback)),
                )
            }
        }
        return builder.build()
    }

    private fun plainBody(board: NotifyBoard, feedback: String?): String = listOfNotNull(
        context.getString(R.string.notify_tracking_disabled).takeIf { board.trackingDisabled },
        feedback,
        board.headline,
        board.heater,
        board.nextBill,
        board.billWarning,
        "${context.getString(R.string.notify_you_spent)}  ${board.spent}",
        board.limit?.let { "${context.getString(R.string.notify_daily_limit)}  $it" },
        board.delta,
        board.canSpend?.let { "${if (board.billsReserved) "Spendable after commitments" else context.getString(R.string.notify_can_spend)}  $it" },
        board.remaining?.let { "${context.getString(R.string.notify_remaining)}  $it" },
        board.daysLeft?.let { "${context.getString(R.string.notify_days_left)}  $it" },
        listOfNotNull(board.latestLabel, board.latestAmount).joinToString("  ").ifBlank { null },
    ).joinToString("\n")

    private fun compactViews(board: NotifyBoard, peek: Boolean): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.notification_compact)
        views.setTextViewText(R.id.notify_spent, board.spent)
        bindOptionalRow(views, R.id.notify_tracking, R.id.notify_tracking,
            context.getString(R.string.notify_tracking_disabled).takeIf { board.trackingDisabled }, NotifyTone.Warn)
        bindOptionalRow(views, R.id.notify_heater, R.id.notify_heater, board.heater)
        bindOptionalRow(views, R.id.notify_next_bill, R.id.notify_next_bill, board.nextBill)
        if (peek || board.nextBill != null) {
            views.setViewVisibility(R.id.notify_limit_row, View.GONE)
            return views
        }
        val limitLine = board.limit?.let { context.getString(R.string.notify_daily_limit_fmt, it) }
        if (limitLine == null && board.delta == null) {
            views.setViewVisibility(R.id.notify_limit_row, View.GONE)
        } else {
            views.setViewVisibility(R.id.notify_limit_row, View.VISIBLE)
            views.setTextViewText(R.id.notify_limit, limitLine.orEmpty())
            bindDelta(views, R.id.notify_delta, board.delta, board.deltaTone)
        }
        return views
    }

    private fun expandedViews(board: NotifyBoard, feedback: String?): RemoteViews {
        val views = RemoteViews(context.packageName, R.layout.notification_expanded)
        bindOptionalRow(views, R.id.notify_tracking, R.id.notify_tracking,
            context.getString(R.string.notify_tracking_disabled).takeIf { board.trackingDisabled }, NotifyTone.Warn)
        bindOptionalRow(views, R.id.notify_quick_feedback, R.id.notify_quick_feedback, feedback)
        bindOptionalRow(views, R.id.notify_heater, R.id.notify_heater, board.heater)
        bindOptionalRow(views, R.id.notify_next_bill, R.id.notify_next_bill, board.nextBill)
        bindOptionalRow(views, R.id.notify_bill_warning, R.id.notify_bill_warning, board.billWarning, NotifyTone.Warn)
        views.setTextViewText(R.id.notify_can_label, if (board.billsReserved) "ТӨЛБӨРҮҮДИЙГ ХАССАН ДҮН" else context.getString(R.string.notify_can_spend))
        if (board.headline.isNullOrBlank()) {
            views.setViewVisibility(R.id.notify_headline, View.GONE)
        } else {
            views.setViewVisibility(R.id.notify_headline, View.VISIBLE)
            views.setTextViewText(R.id.notify_headline, board.headline)
        }
        if (board.hasLimit) {
            views.setViewVisibility(R.id.notify_bar, View.VISIBLE)
            views.setProgressBar(R.id.notify_bar, 100, board.progress, false)
        } else {
            views.setViewVisibility(R.id.notify_bar, View.GONE)
        }
        views.setTextViewText(R.id.notify_spent_value, board.spent)
        bindOptionalRow(views, R.id.notify_limit_row, R.id.notify_limit_value, board.limit)
        if (board.delta.isNullOrBlank()) {
            views.setViewVisibility(R.id.notify_delta_row, View.GONE)
        } else {
            views.setViewVisibility(R.id.notify_delta_row, View.VISIBLE)
            bindDelta(views, R.id.notify_delta_value, board.delta, board.deltaTone)
        }
        bindOptionalRow(views, R.id.notify_can_row, R.id.notify_can_value, board.canSpend, board.canSpendTone)
        bindOptionalRow(views, R.id.notify_remain_row, R.id.notify_remain_value, board.remaining)
        bindOptionalRow(views, R.id.notify_days_row, R.id.notify_days_value, board.daysLeft)
        if (board.latestLabel.isNullOrBlank()) {
            views.setViewVisibility(R.id.notify_latest_row, View.GONE)
        } else {
            views.setViewVisibility(R.id.notify_latest_row, View.VISIBLE)
            views.setTextViewText(R.id.notify_latest_label, board.latestLabel)
            views.setTextViewText(R.id.notify_latest_value, board.latestAmount.orEmpty())
        }
        return views
    }

    private fun bindOptionalRow(
        views: RemoteViews,
        rowId: Int,
        valueId: Int,
        value: String?,
        tone: NotifyTone = NotifyTone.Neutral,
    ) {
        if (value.isNullOrBlank()) {
            views.setViewVisibility(rowId, View.GONE)
            return
        }
        views.setViewVisibility(rowId, View.VISIBLE)
        views.setTextViewText(valueId, value)
        if (tone != NotifyTone.Neutral) {
            views.setTextColor(valueId, toneColor(tone))
        }
    }

    private fun bindDelta(views: RemoteViews, id: Int, text: String?, tone: NotifyTone) {
        if (text.isNullOrBlank()) {
            views.setViewVisibility(id, View.GONE)
            return
        }
        views.setViewVisibility(id, View.VISIBLE)
        views.setTextViewText(id, text)
        views.setTextColor(id, toneColor(tone))
    }

    private fun toneColor(tone: NotifyTone): Int = when (tone) {
        NotifyTone.Good -> ContextCompat.getColor(context, R.color.notify_good)
        NotifyTone.Bad -> ContextCompat.getColor(context, R.color.notify_bad)
        NotifyTone.Warn -> ContextCompat.getColor(context, R.color.notify_warn)
        NotifyTone.Neutral -> ContextCompat.getColor(context, R.color.notify_warn)
    }

    private fun openActivity(tab: String): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            action = "life.android.OPEN_ACTIVITY"
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("open", tab)
        }
        return PendingIntent.getActivity(
            context,
            tab.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun ensureChannels() {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_EXPENSES,
                context.getString(R.string.channel_expenses_name),
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = context.getString(R.string.channel_expenses_desc)
                enableVibration(true)
            },
        )
        manager.createNotificationChannel(
            NotificationChannel(
                CHANNEL_LISTEN,
                context.getString(R.string.channel_listen_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = context.getString(R.string.channel_listen_desc)
            },
        )
    }

    companion object {
        const val CHANNEL_EXPENSES = "expenses"
        const val CHANNEL_LISTEN = "listen"
        const val LISTEN_ID = 7
    }
}
