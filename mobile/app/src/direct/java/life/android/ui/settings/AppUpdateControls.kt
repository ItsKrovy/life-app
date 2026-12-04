package life.android.ui.settings

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import life.android.ui.components.Muted
import life.android.update.AppUpdates
import life.android.update.UpdateStatus

@Suppress("UNUSED_PARAMETER")
@Composable
internal fun AppUpdatePrompt(updates: AppUpdates) = Unit

@Composable
internal fun AppUpdateControls(updates: AppUpdates) {
    if (!updates.enabled) return
    val context = LocalContext.current
    val update by updates.state.collectAsStateWithLifecycle()
    val text = when (update.status) {
        UpdateStatus.Idle -> null
        UpdateStatus.Checking -> "Шинэчлэл шалгаж байна…"
        UpdateStatus.Current -> "Хамгийн сүүлийн хувилбар суусан байна."
        UpdateStatus.Permission -> "Шинэ хувилбар ${update.version} бэлэн байна."
        UpdateStatus.Installing -> "${update.version} хувилбарыг суулгаж байна…"
        UpdateStatus.Confirm -> "${update.version} хувилбарыг суулгахыг баталгаажуулна уу."
        UpdateStatus.Ready -> "${update.version} хувилбар суулгахад бэлэн байна."
        UpdateStatus.Failed -> "Шинэчлэл амжилтгүй боллоо. Дахин оролдоно уу."
    }
    Spacer(Modifier.height(8.dp))
    text?.let { Muted(it) }
    when {
        update.status == UpdateStatus.Confirm -> {
            OutlinedButton(onClick = {
                updates.confirmationIntent()?.let(context::startActivity)
            }) { Text("Суулгах") }
        }
        !updates.canInstall() -> {
            Muted("Автомат шинэчлэлд Life-д апп суулгах зөвшөөрөл өгнө үү.")
            OutlinedButton(onClick = { context.startActivity(updates.permissionIntent()) }) {
                Text("Суулгах зөвшөөрөл өгөх")
            }
        }
        else -> {
            OutlinedButton(
                onClick = { updates.check(userRequested = true) },
                enabled = update.status != UpdateStatus.Checking && update.status != UpdateStatus.Installing,
            ) { Text(if (update.status == UpdateStatus.Ready) "Суулгах" else "Шинэчлэл шалгах") }
        }
    }
}

@Composable
internal fun UpdateStatusText(updates: AppUpdates) {
    val update by updates.state.collectAsStateWithLifecycle()
    val status = if (!updates.enabled) "Туршилтын хувилбар" else when (update.status) {
        UpdateStatus.Idle -> "Direct · R2"
        UpdateStatus.Checking -> "Шалгаж байна…"
        UpdateStatus.Current -> "Шинэ хувилбар алга"
        UpdateStatus.Permission -> "Суулгах зөвшөөрөл шаардлагатай"
        UpdateStatus.Installing -> "Суулгаж байна…"
        UpdateStatus.Confirm -> "Суулгах баталгаажуулалт шаардлагатай"
        UpdateStatus.Ready -> "Суулгахад бэлэн"
        UpdateStatus.Failed -> "Шинэчлэл амжилтгүй"
    }
    Muted("Шинэчлэл · $status")
}
