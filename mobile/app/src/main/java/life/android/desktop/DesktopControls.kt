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
        Eyebrow("Алсын зайн PC зогсоолт")
        Spacer(Modifier.height(8.dp))
        Muted("PC дээр Life-ийн ширээний тохиргоонд алсын хаалтыг идэвхжүүлнэ. PC сэрүүн, онлайн байх ёстой бөгөөд тасалбарт Life ажиллуулж байх ёстой.")
        if (state.loaded && state.devices.isEmpty()) Muted("Одоогоор бүртгэлтэй PC байхгүй.")
        for (device in state.devices) {
            Spacer(Modifier.height(12.dp))
            Text(device.name, color = lifeColors.text, fontWeight = FontWeight.SemiBold)
            val latest = device.commands.lastOrNull()
            val active = latest?.status in listOf("pending", "countdown")
            Muted(if (!device.enabled) "Алсын залгалт идэвхгүй болсон" else when (latest?.status) {
                "pending" -> "PC-г хүлээж байна · хүсэлтийн хугацаа нэг минутын дараа дуусгавар болно"
                "countdown" -> "PC хүсэлтийг хүлээн авсан · 30 секундын тооцол"
                "executing" -> "PC зогсоох зөвшөөрөлтэй · эцсийн үр дүн нь олдохгүй байж магадгүй"
                "accepted" -> "Windows зогсоол хүлээн зөвшөөрөгдсөн · хадгаламжгүй ажил үүнийг хааж магадгүй"
                "failed" -> latest.message ?: "PC зогсож чадаагүй"
                "canceled" -> "Тасалбарыг цуцлав"
                "expired" -> "Үргэлжлэх хугацаа дууссан · PC офлайн байж магадгүй"
                else -> "PC хариулах үед холбооны байдал идэвхтэй · шалгагдаж байна"
            })
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { confirm = device }, enabled = !state.busy && device.enabled && !active) { Text("PC-г хаах") }
                if (active && latest != null) OutlinedButton(onClick = { vm.cancelDesktop(device.id, latest.id) }, enabled = !state.busy) { Text("Цуцлах") }
            }
        }
        state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        OutlinedButton(onClick = vm::refreshDesktop, enabled = !state.busy) { Text(if (state.busy) "Ажиллах…" else "PC-ийг шинэчлэх") }
    }
    confirm?.let { device ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text("${device.name}-г хаах уу?") },
            text = { Text("PC нь Хүлээнэ гэсэн сонголтоор 30 секундын сүүлчийн тоог харуулна. Сахиулагдаагүй ажилтай програмууд хаахаас урьдчилан сэргийлж болно. PC хариу үйлдэл хийж чадахгүй бол хүсэлт нэг минутын дараа дуусгавар болно.") },
            confirmButton = { TextButton(onClick = { confirm = null; vm.shutdownDesktop(device.id) }) { Text("PC-г хаах") } },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text("PC-г унтраагаад бай") } },
        )
    }
}
