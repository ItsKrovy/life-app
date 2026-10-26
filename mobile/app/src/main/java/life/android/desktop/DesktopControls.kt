package life.android.desktop

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import life.android.ui.LifeViewModel
import life.android.ui.components.Eyebrow
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

@Composable
fun DesktopControls(vm: LifeViewModel) {
    val state by vm.desktop.state.collectAsStateWithLifecycle()
    var confirm by remember { mutableStateOf<DesktopDevice?>(null) }
    LaunchedEffect(Unit) { vm.refreshDesktop() }
    LifeCard {
        Eyebrow("Remote PC shutdown")
        Spacer(Modifier.height(8.dp))
        Muted("Enable remote shutdown in Life's Desktop settings on your PC. The PC must be awake, online, and running Life in the tray.")
        if (state.loaded && state.devices.isEmpty()) Muted("No PCs registered yet.")
        for (device in state.devices) {
            Spacer(Modifier.height(12.dp))
            Text(device.name, color = lifeColors.text, fontWeight = FontWeight.SemiBold)
            val latest = device.commands.lastOrNull()
            val active = latest?.status in listOf("pending", "countdown")
            Muted(if (!device.enabled) "Remote shutdown disabled" else when (latest?.status) {
                "pending" -> "Waiting for PC · request expires after one minute"
                "countdown" -> "PC received request · 30-second countdown"
                "executing" -> "PC authorized to shut down · final result may be unavailable"
                "accepted" -> "Windows accepted shutdown · unsaved work may block it"
                "failed" -> latest.message ?: "PC could not shut down"
                "canceled" -> "Shutdown canceled"
                "expired" -> "Request expired · PC may be offline"
                else -> "Enabled · connection status is checked when the PC responds"
            })
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { confirm = device }, enabled = !state.busy && device.enabled && !active) { Text("Shut down PC") }
                if (active && latest != null) OutlinedButton(onClick = { vm.cancelDesktop(device.id, latest.id) }, enabled = !state.busy) { Text("Cancel") }
            }
        }
        state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        OutlinedButton(onClick = vm::refreshDesktop, enabled = !state.busy) { Text(if (state.busy) "Working…" else "Refresh PCs") }
    }
    confirm?.let { device ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text("Shut down ${device.name}?") },
            text = { Text("The PC will show a 30-second countdown with a Cancel option. Applications with unsaved work may prevent shutdown. A request expires after one minute if the PC cannot act on it.") },
            confirmButton = { TextButton(onClick = { confirm = null; vm.shutdownDesktop(device.id) }) { Text("Shut down PC") } },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text("Keep PC on") } },
        )
    }
}
