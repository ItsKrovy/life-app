package life.android.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import life.android.data.CategoryBreakdown
import life.android.data.DailyPoint
import life.android.data.Money
import life.android.data.Tone
import life.android.ui.theme.lifeColors

@Composable
fun DailyBars(
    points: List<DailyPoint>,
    currency: String,
    modifier: Modifier = Modifier,
) {
    if (points.isEmpty()) return
    val colors = lifeColors
    val max = (points.maxOf { maxOf(it.total, it.limit) }).coerceAtLeast(1.0)
    Column(modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .height(132.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            points.forEach { point ->
                val raw = (point.total / max).toFloat()
                val frac = if (raw.isFinite()) raw.coerceIn(0f, 1f) else 0f
                val over = point.limit > 0 && point.total > point.limit
                val barColor = when {
                    point.total <= 0 -> colors.border
                    over -> colors.bad
                    else -> colors.accent
                }
                Column(
                    Modifier.weight(1f).fillMaxHeight(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Bottom,
                ) {
                    Box(
                        Modifier
                            .fillMaxWidth()
                            .weight(1f, fill = true),
                        contentAlignment = Alignment.BottomCenter,
                    ) {
                        Box(
                            Modifier
                                .fillMaxWidth()
                                .fillMaxHeight(frac.coerceAtLeast(0.03f))
                                .clip(RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp))
                                .background(barColor),
                        )
                    }
                }
            }
        }
        Canvas(Modifier.fillMaxWidth().height(1.dp)) {
            val limit = points.lastOrNull()?.limit ?: 0.0
            if (limit > 0) {
                val y = 0f
                drawLine(
                    color = colors.muted.copy(alpha = 0.5f),
                    start = Offset(0f, y),
                    end = Offset(size.width, y),
                    strokeWidth = 2f,
                    cap = StrokeCap.Round,
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 8f)),
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            points.forEachIndexed { i, p ->
                if (i == 0 || i == points.lastIndex || i == points.size / 2) {
                    Text(p.label.take(3), color = colors.soft, fontSize = 10.sp)
                }
            }
        }
        Muted("Дашсан мэдрэмж · хаалт ${Money.format(points.lastOrNull()?.limit ?: 0.0, currency)}")
    }
}

@Composable
fun CategoryBars(
    rows: List<CategoryBreakdown>,
    currency: String,
    modifier: Modifier = Modifier,
) {
    if (rows.isEmpty()) {
        Muted("Энэ сард хараахан зарцуулалт байхгүй байна")
        return
    }
    val max = rows.maxOf { it.total }.coerceAtLeast(1.0)
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        rows.forEach { row ->
            Column {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(
                        "${row.emoji}  ${row.label}",
                        color = lifeColors.text,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    Text(
                        Money.format(row.total, currency),
                        color = lifeColors.muted,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
                Spacer(Modifier.height(6.dp))
                ProgressTrack(
                    fraction = (row.total / max).toFloat(),
                    tone = Tone.Accent,
                    height = 7.dp,
                )
            }
        }
    }
}

@Composable
fun BudgetRow(
    label: String,
    spent: Double,
    limit: Double,
    currency: String,
    footerLeft: String?,
    footerRight: String?,
    overCovered: Boolean = false,
) {
    val frac = if (limit > 0) (spent / limit).toFloat() else 0f
    val tone = when {
        limit <= 0 -> Tone.Neutral
        spent > limit && overCovered -> Tone.Warn
        spent > limit -> Tone.Bad
        spent > limit * 0.85f -> Tone.Warn
        else -> Tone.Good
    }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(label, color = lifeColors.text, fontSize = 13.sp, fontWeight = FontWeight.Medium)
            Text(
                if (limit > 0) "${Money.format(spent, currency)} / ${Money.format(limit, currency)}"
                else Money.format(spent, currency),
                color = lifeColors.muted,
                fontSize = 12.sp,
            )
        }
        Spacer(Modifier.height(8.dp))
        ProgressTrack(frac, tone = tone, height = 10.dp)
        if (footerLeft != null || footerRight != null) {
            Spacer(Modifier.height(6.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Muted(footerLeft.orEmpty())
                Muted(footerRight.orEmpty())
            }
        }
    }
}

@Composable
fun Chip(text: String, selected: Boolean, onClick: () -> Unit) {
    val colors = lifeColors
    Text(
        text = text,
        modifier = Modifier
            .clip(RoundedCornerShape(99.dp))
            .background(if (selected) colors.accentDim else colors.elevated)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
        color = if (selected) colors.accent else colors.muted,
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
    )
}
