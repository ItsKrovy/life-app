package life.android.ui.activity

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import life.android.data.ActionLog
import life.android.data.ActionLogEntry
import life.android.data.ActionLogGroup
import life.android.data.MobileSnapshot
import life.android.data.formatStamp
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

fun LazyListScope.logsItems(snapshot: MobileSnapshot) {
    val groups = ActionLog.groups(snapshot)
    if (groups.isEmpty()) {
        item {
            Muted("Одоохондоо бүртгэгдсэн зүйл байхгүй. Үйл ажиллагаа, цикл, cron, банк SMS нь шинэ циклийн дараа ч гэсэн энд үлддэг.")
        }
        return
    }
    item {
        Muted("${snapshot.actionLog.entries.size} үйл явдлууд · мөнхөд хадгалагддаг · устгах боломжгүй")
        Spacer(Modifier.height(8.dp))
    }
    items(groups, key = { it.id }) { group ->
        LogGroupCard(group, snapshot.currency)
        Spacer(Modifier.height(10.dp))
    }
}

@Composable
private fun LogGroupCard(group: ActionLogGroup, currency: String) {
    val colors = lifeColors
    var open by rememberSaveable(group.id) {
        mutableStateOf(group.live || group.kind == "other")
    }
    val summary = ActionLog.amountLine(group.amounts, currency)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(colors.card)
            .padding(14.dp),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable { open = !open },
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Top,
        ) {
            Column(Modifier.weight(1f)) {
                Text(
                    if (group.live) "${group.label} · амьд" else group.label,
                    color = colors.text,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 16.sp,
                )
                Spacer(Modifier.height(2.dp))
                Muted(
                    buildString {
                        append(group.entries.size)
                        append(if (group.entries.size == 1) " event" else " events")
                        if (summary.isNotBlank()) {
                            append(" · ")
                            append(summary)
                        }
                    },
                    maxLines = 3,
                )
            }
            Icon(
                if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                contentDescription = if (open) "Улаанбаатар" else "өргөжүүлнэ",
                tint = colors.muted,
            )
        }
        AnimatedVisibility(visible = open) {
            Column(Modifier.padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                group.entries.forEach { row ->
                    LogRow(row, currency)
                }
            }
        }
    }
}

@Composable
private fun LogRow(row: ActionLogEntry, currency: String) {
    val colors = lifeColors
    val amounts = ActionLog.amountLine(row.amounts, currency)
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Text(ActionLog.typeEmoji(row.type), fontSize = 16.sp)
        Column(Modifier.weight(1f)) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(row.title, color = colors.text, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                Text(
                    ActionLog.sourceLabel(row.source),
                    color = colors.soft,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 0.6.sp,
                )
            }
            if (!row.detail.isNullOrBlank()) {
                Muted(row.detail, maxLines = 2)
            }
            if (amounts.isNotBlank()) {
                Text(
                    amounts,
                    color = colors.muted,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace,
                )
            }
        }
        Text(formatStamp(row.at), color = colors.soft, fontSize = 11.sp)
    }
}
