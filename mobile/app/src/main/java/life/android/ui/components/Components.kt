package life.android.ui.components

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import life.android.data.LiveStatus
import life.android.data.Tone
import life.android.ui.theme.lifeColors

val CardShape = RoundedCornerShape(20.dp)
val InnerShape = RoundedCornerShape(14.dp)

@Composable
fun toneColor(tone: Tone): Color {
    val c = lifeColors
    return when (tone) {
        Tone.Accent -> c.accent
        Tone.Good -> c.good
        Tone.Warn -> c.warn
        Tone.Bad -> c.bad
        Tone.Neutral, Tone.Default -> c.text
    }
}

@Composable
fun LifeCard(
    modifier: Modifier = Modifier,
    glow: Boolean = false,
    tone: Tone = Tone.Default,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = lifeColors
    val borderColor = when (tone) {
        Tone.Good, Tone.Accent -> colors.accent.copy(alpha = 0.28f)
        Tone.Warn -> colors.warn.copy(alpha = 0.35f)
        Tone.Bad -> colors.bad.copy(alpha = 0.4f)
        else -> colors.border
    }
    val shape = CardShape
    val base = Modifier
        .fillMaxWidth()
        .then(modifier)
        .then(
            if (glow) {
                Modifier.drawBehind {
                    drawCircle(
                        brush = Brush.radialGradient(
                            listOf(colors.accent.copy(alpha = 0.18f), Color.Transparent),
                        ),
                        radius = size.maxDimension * 0.7f,
                        center = androidx.compose.ui.geometry.Offset(size.width * 0.9f, size.height * 0.1f),
                    )
                }
            } else Modifier,
        )
        .clip(shape)
        .background(colors.card)
        .border(1.dp, borderColor, shape)
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
        .padding(18.dp)
    Column(modifier = base, content = content)
}

@Composable
fun Eyebrow(text: String, color: Color = lifeColors.muted) {
    Text(
        text = text.uppercase(),
        color = color,
        fontSize = 11.sp,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 1.4.sp,
    )
}

@Composable
fun MoneyText(
    text: String,
    modifier: Modifier = Modifier,
    color: Color = lifeColors.text,
    size: TextUnit = 28.sp,
    weight: FontWeight = FontWeight.SemiBold,
) {
    Text(
        text = text,
        modifier = modifier,
        color = color,
        fontSize = size,
        fontWeight = weight,
        fontFamily = FontFamily.Monospace,
        letterSpacing = (-0.6).sp,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
fun Muted(text: String, modifier: Modifier = Modifier, maxLines: Int = 3) {
    Text(
        text = text,
        modifier = modifier,
        color = lifeColors.muted,
        fontSize = 13.sp,
        lineHeight = 18.sp,
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
    )
}

@Composable
fun StatTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    hint: String? = null,
    tone: Tone = Tone.Default,
) {
    val colors = lifeColors
    Column(
        modifier
            .clip(InnerShape)
            .background(colors.elevated)
            .border(1.dp, colors.border, InnerShape)
            .padding(14.dp),
    ) {
        Eyebrow(label)
        Spacer(Modifier.height(8.dp))
        MoneyText(value, color = toneColor(tone), size = 20.sp)
        if (!hint.isNullOrBlank()) {
            Spacer(Modifier.height(4.dp))
            Muted(hint, maxLines = 2)
        }
    }
}

@Composable
fun ProgressTrack(
    fraction: Float,
    modifier: Modifier = Modifier,
    tone: Tone = Tone.Accent,
    height: Dp = 8.dp,
) {
    val colors = lifeColors
    val fill = toneColor(tone)
    val width = fraction.coerceIn(0f, 1f)
    Box(
        modifier
            .fillMaxWidth()
            .height(height)
            .clip(RoundedCornerShape(99.dp))
            .background(colors.border),
    ) {
        if (width > 0f) {
            Box(
                Modifier
                    .fillMaxWidth(width)
                    .height(height)
                    .background(fill),
            )
        }
    }
}

@Composable
fun LivePill(status: LiveStatus?) {
    val colors = lifeColors
    val (label, color) = when (status) {
        LiveStatus.Live -> "Шууд" to colors.good
        LiveStatus.Connecting -> "Холбогдож байна" to colors.warn
        LiveStatus.Manual -> "Гараар синк хийх" to colors.muted
        LiveStatus.Offline -> "Сүлжээгүй" to colors.bad
        null -> return
    }
    val pulse = rememberInfiniteTransition(label = "live")
    val alpha by pulse.animateFloat(
        initialValue = 1f,
        targetValue = if (status == LiveStatus.Live) 0.35f else 1f,
        animationSpec = infiniteRepeatable(tween(900), RepeatMode.Reverse),
        label = "dot",
    )
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .clip(RoundedCornerShape(99.dp))
            .background(color.copy(alpha = 0.12f))
            .padding(horizontal = 10.dp, vertical = 5.dp),
    ) {
        Box(
            Modifier
                .size(7.dp)
                .clip(CircleShape)
                .background(color.copy(alpha = alpha)),
        )
        Spacer(Modifier.width(6.dp))
        Text(label, color = color, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun IconBadge(color: Color, content: @Composable () -> Unit) {
    Box(
        Modifier
            .size(42.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(color.copy(alpha = 0.12f))
            .border(1.dp, color.copy(alpha = 0.28f), RoundedCornerShape(12.dp)),
        contentAlignment = Alignment.Center,
    ) { content() }
}

@Composable
fun SectionLabel(text: String, trailing: String? = null) {
    Row(
        Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, color = lifeColors.text, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
        if (trailing != null) Muted(trailing)
    }
}

@Composable
fun SegmentedTabs(
    items: List<Pair<String, String>>,
    selected: String,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = lifeColors
    Row(
        modifier
            .fillMaxWidth()
            .clip(InnerShape)
            .background(colors.elevated)
            .border(1.dp, colors.border, InnerShape)
            .padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        items.forEach { (id, label) ->
            val active = id == selected
            Box(
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (active) colors.accentDim else Color.Transparent)
                    .then(
                        if (active) Modifier.border(
                            1.dp,
                            colors.accent.copy(alpha = 0.2f),
                            RoundedCornerShape(10.dp),
                        ) else Modifier,
                    )
                    .clickable { onSelect(id) }
                    .padding(horizontal = 8.dp, vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    color = if (active) colors.accent else colors.muted,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
fun TwoCol(content: @Composable RowScope.() -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        content = content,
    )
}

@Composable
fun parseHex(color: String): Color = runCatching {
    val c = color.removePrefix("#")
    val v = c.toLong(16)
    if (c.length <= 6) Color(0xFF000000 or v) else Color(v)
}.getOrDefault(lifeColors.muted)

@Composable
fun contrastOn(color: Color): Color =
    if (color.luminance() > 0.45f) Color(0xFF171521) else Color.White
