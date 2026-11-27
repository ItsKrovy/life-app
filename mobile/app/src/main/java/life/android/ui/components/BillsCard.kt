package life.android.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import life.android.data.FxStatus
import life.android.data.BillAdvice
import life.android.data.BillCopy
import life.android.data.Tone
import life.android.ui.theme.lifeColors

@Composable
fun BillsCard(advice: BillAdvice?, fxStatus: FxStatus? = null) {
    val fxWarning = BillCopy.fxWarning(advice?.fxStatus ?: fxStatus)
    if (advice?.next == null) {
        if (fxWarning != null) LifeCard(tone = Tone.Warn) { Text(fxWarning, color = lifeColors.warn) }
        return
    }
    LifeCard(tone = if ((advice.shortfall ?: 0.0) > 0) Tone.Warn else Tone.Accent) {
        if (fxWarning != null) {
            Text(fxWarning, color = lifeColors.warn)
            Spacer(Modifier.height(8.dp))
        }
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            IconBadge(lifeColors.accent) {
                Icon(Icons.Outlined.CalendarMonth, null, tint = lifeColors.accent)
            }
            Column(Modifier.weight(1f)) {
                Eyebrow("Зорилго", color = lifeColors.accent)
                Spacer(Modifier.height(3.dp))
                Text("Төлбөр гарч байна", color = lifeColors.text, fontWeight = FontWeight.SemiBold)
            }
        }
        Spacer(Modifier.height(14.dp))
        Text(BillCopy.nextLine(advice).orEmpty(), color = lifeColors.text, fontWeight = FontWeight.Medium)
        BillCopy.periodLine(advice.next?.periodStart, advice.next?.periodEnd)?.let {
            Spacer(Modifier.height(4.dp))
            Muted(it)
        }
        BillCopy.warning(advice)?.let {
            Spacer(Modifier.height(8.dp))
            Muted(it)
        }
        BillCopy.reservedFundLine(advice)?.let {
            Spacer(Modifier.height(8.dp))
            Muted(it)
        }
        Spacer(Modifier.height(8.dp))
        Muted("${advice.through}-ээр дамжуулан тооцоо гаргах. Төлбөрийг удирдаж, вэб төвд төлбөрийг тэмдэглэх.")
    }
}
