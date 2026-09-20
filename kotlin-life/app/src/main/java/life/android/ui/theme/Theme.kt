package life.android.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

@Immutable
data class LifeColors(
    val bg: Color,
    val elevated: Color,
    val card: Color,
    val border: Color,
    val text: Color,
    val muted: Color,
    val soft: Color,
    val accent: Color,
    val accentStrong: Color,
    val accentDim: Color,
    val warn: Color,
    val bad: Color,
    val good: Color,
)

val LocalLifeColors = staticCompositionLocalOf {
    LifeColors(
        bg = BgDark,
        elevated = BgElevatedDark,
        card = CardDark,
        border = BorderDark,
        text = TextDark,
        muted = MutedDark,
        soft = SoftDark,
        accent = Accent,
        accentStrong = AccentStrong,
        accentDim = AccentDim,
        warn = Warn,
        bad = Bad,
        good = Good,
    )
}

val DarkLife = LifeColors(
    bg = BgDark,
    elevated = BgElevatedDark,
    card = CardDark,
    border = BorderDark,
    text = TextDark,
    muted = MutedDark,
    soft = SoftDark,
    accent = Accent,
    accentStrong = AccentStrong,
    accentDim = AccentDim,
    warn = Warn,
    bad = Bad,
    good = Good,
)

val LightLife = LifeColors(
    bg = BgLight,
    elevated = BgElevatedLight,
    card = CardLight,
    border = BorderLight,
    text = TextLight,
    muted = MutedLight,
    soft = SoftLight,
    accent = Color(0xFF7C3AED),
    accentStrong = Color(0xFF7C3AED),
    accentDim = Color(0x1A7C3AED),
    warn = Color(0xFFD97706),
    bad = Color(0xFFDC2626),
    good = Color(0xFF059669),
)

private val DarkScheme = darkColorScheme(
    primary = Accent,
    onPrimary = Color.White,
    background = BgDark,
    onBackground = TextDark,
    surface = CardDark,
    onSurface = TextDark,
    surfaceVariant = BgElevatedDark,
    onSurfaceVariant = MutedDark,
    error = Bad,
    outline = BorderDark,
)

private val LightScheme = lightColorScheme(
    primary = Color(0xFF7C3AED),
    onPrimary = Color.White,
    background = BgLight,
    onBackground = TextLight,
    surface = CardLight,
    onSurface = TextLight,
    surfaceVariant = Color(0xFFF4F4F5),
    onSurfaceVariant = MutedLight,
    error = Color(0xFFDC2626),
    outline = BorderLight,
)

val LifeTypography = androidx.compose.material3.Typography(
    displayLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 36.sp,
        letterSpacing = (-1).sp,
    ),
    headlineLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Bold,
        fontSize = 28.sp,
        letterSpacing = (-0.8).sp,
    ),
    headlineMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 22.sp,
        letterSpacing = (-0.4).sp,
    ),
    titleLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 18.sp,
    ),
    bodyLarge = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 24.sp,
    ),
    bodyMedium = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    ),
    labelSmall = TextStyle(
        fontFamily = FontFamily.SansSerif,
        fontWeight = FontWeight.SemiBold,
        fontSize = 11.sp,
        letterSpacing = 1.2.sp,
    ),
)

@Composable
fun LifeTheme(darkTheme: Boolean = true, content: @Composable () -> Unit) {
    val colors = if (darkTheme) DarkLife else LightLife
    CompositionLocalProvider(LocalLifeColors provides colors) {
        MaterialTheme(
            colorScheme = if (darkTheme) DarkScheme else LightScheme,
            typography = LifeTypography,
            content = content,
        )
    }
}

val lifeColors: LifeColors
    @Composable get() = LocalLifeColors.current
