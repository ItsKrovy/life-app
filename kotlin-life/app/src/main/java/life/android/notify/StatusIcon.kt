package life.android.notify

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Typeface
import life.android.data.Money

object StatusIcon {
    private const val DP_SIZE = 48f

    fun render(total: Double, currency: String): Bitmap {
        val density = android.content.res.Resources.getSystem().displayMetrics.density
        val size = (DP_SIZE * density).toInt().coerceAtLeast(64)
        val text = Money.compact(total)

        val width = size.toFloat()
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
            isFakeBoldText = true
            textAlign = Paint.Align.CENTER
        }
        var textSize = size * 0.98f
        val maxWidth = width * 0.96f
        repeat(24) {
            paint.textSize = textSize
            if (paint.measureText(text) <= maxWidth) return@repeat
            textSize *= 0.9f
        }

        val bounds = Rect()
        paint.getTextBounds(text, 0, text.length, bounds)
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ALPHA_8)
        val canvas = Canvas(bitmap)
        val y = (size - bounds.height()) / 2f - bounds.top
        canvas.drawText(text, width / 2f, y, paint)
        return bitmap
    }
}