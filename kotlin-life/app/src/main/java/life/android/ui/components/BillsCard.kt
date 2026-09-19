package life.android.ui.components

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import life.android.data.BillAdvice
import life.android.data.BillCopy
import life.android.data.Tone
import life.android.ui.theme.lifeColors

@Composable
fun BillsCard(advice: BillAdvice?) {
    if (advice?.next == null) return
    LifeCard(tone = if ((advice.shortfall ?: 0.0) > 0) Tone.Warn else Tone.Default) {
        Eyebrow("Bills & subscriptions")
        Spacer(Modifier.height(8.dp))
        Text(BillCopy.nextLine(advice).orEmpty(), color = lifeColors.text, fontWeight = FontWeight.SemiBold)
        BillCopy.warning(advice)?.let {
            Spacer(Modifier.height(6.dp))
            Muted(it)
        }
        Spacer(Modifier.height(6.dp))
        Muted("Estimates through ${advice.through}. Manage bills and mark payments in the web hub.")
    }
}
