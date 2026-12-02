package life.android.ui.spend

import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import life.android.data.PrefsStore

private const val PAUSE_SECONDS = 300
private const val TWO_WEEKS = 14L * 24 * 60 * 60 * 1000
private val actions = listOf(
    "Утсаа тавиад түр алхъя.",
    "Хэдэн удаа алгуур амьсгалъя.",
    "Итгэдэг хүнтэйгээ холбогдъё.",
)

@Composable
fun BetPauseDialog(prefs: PrefsStore, baseUrl: String, onDismiss: () -> Unit, onQuietChanged: (Boolean) -> Unit) {
    var phase by rememberSaveable { mutableStateOf("pause") }
    var seconds by rememberSaveable { mutableIntStateOf(PAUSE_SECONDS) }
    var deadline by rememberSaveable { mutableLongStateOf(SystemClock.elapsedRealtime() + PAUSE_SECONDS * 1000) }
    var action by rememberSaveable { mutableIntStateOf(prefs.betPauseAction.coerceIn(actions.indices)) }
    var contact by rememberSaveable { mutableStateOf(prefs.betPauseContact) }
    var quiet by rememberSaveable { mutableStateOf(prefs.quietBetting) }
    var checkIns by rememberSaveable { mutableStateOf(prefs.betPauseCheckIns) }
    var saved by rememberSaveable { mutableStateOf(false) }
    var intentError by rememberSaveable { mutableStateOf(false) }
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current
    val number = contact.replace(Regex("[\\s()-]"), "").takeIf { it.matches(Regex("\\+?[0-9]{6,15}")) }
    val activeNumber = prefs.betPauseContact
    val recent = recentCheckIns(checkIns, System.currentTimeMillis())

    LaunchedEffect(phase, deadline) {
        if (phase != "pause") return@LaunchedEffect
        while (phase == "pause") {
            seconds = ((deadline - SystemClock.elapsedRealtime() + 999) / 1000).toInt().coerceIn(0, PAUSE_SECONDS)
            if (seconds == 0) phase = "decide" else delay(250)
        }
    }

    fun restart() {
        deadline = SystemClock.elapsedRealtime() + PAUSE_SECONDS * 1000
        seconds = PAUSE_SECONDS
        phase = "pause"
    }

    fun textContact() {
        intentError = runCatching {
            context.startActivity(Intent(Intent.ACTION_SENDTO, Uri.fromParts("sms", activeNumber, null)))
        }.isFailure
    }

    fun record(bet: Boolean) {
        if (saved) return
        val now = System.currentTimeMillis()
        checkIns = (recentCheckIns(checkIns, now) + "$now:${if (bet) 1 else 0}").joinToString(",")
        prefs.betPauseCheckIns = checkIns
        saved = true
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (phase == "settings") "Завсарлагын тохиргоо" else "Түр завсарлая") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                when (phase) {
                    "pause" -> {
                        Text("Бооцооны апп эсвэл сайтаа хаагаад түр холдоорой.")
                        Text("%d:%02d".format(seconds / 60, seconds % 60), fontSize = 36.sp)
                        Text(actions[prefs.betPauseAction.coerceIn(actions.indices)])
                        Button(onClick = { phase = "decide" }, modifier = Modifier.fillMaxWidth()) { Text("Үргэлжлүүлэх") }
                        if (prefs.betPauseAction == 2 && activeNumber.isNotEmpty()) {
                            TextButton(onClick = ::textContact) { Text("Мессеж бичих") }
                        }
                    }
                    "decide" -> {
                        Button(onClick = { phase = "check-in" }, modifier = Modifier.fillMaxWidth()) { Text("Мөнгөө өөртөө үлдээх") }
                        OutlinedButton(onClick = { phase = "support" }, modifier = Modifier.fillMaxWidth()) { Text("Бооцоо тавих хүсэл хэвээр байна") }
                        TextButton(onClick = {
                            intentError = runCatching { uriHandler.openUri("$baseUrl/spend/pause?view=savings") }.isFailure
                        }) { Text("Хадгаламжийн сонголтыг вэб дээр нээх") }
                    }
                    "support" -> {
                        Text("Танд яг одоо шийдэх шаардлага байхгүй. Дахин түр хүлээж эсвэл итгэдэг хүнтэйгээ холбогдоорой.")
                        Button(onClick = ::restart, modifier = Modifier.fillMaxWidth()) { Text("Дахин завсарлах") }
                        if (activeNumber.isNotEmpty()) TextButton(onClick = ::textContact) { Text("Мессеж бичих") }
                        TextButton(onClick = { phase = "check-in" }) { Text("Дуусгах") }
                    }
                    "check-in" -> {
                        if (saved) Text("Хариултыг энэ төхөөрөмж дээр хадгаллаа.") else {
                            Text("Энэ удаа бодитоор бооцоо тавьсан уу?")
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = { record(false) }) { Text("Үгүй") }
                                OutlinedButton(onClick = { record(true) }) { Text("Тийм") }
                            }
                        }
                    }
                    "settings" -> {
                        Text("Бооцоо тавимаар санагдахад хийх зүйл")
                        actions.forEachIndexed { index, label ->
                            TextButton(onClick = { action = index }) { Text(if (action == index) "✓  $label" else label) }
                        }
                        OutlinedTextField(
                            value = contact,
                            onValueChange = { contact = it.take(24) },
                            label = { Text("Итгэдэг хүний утас (заавал биш)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Checkbox(checked = quiet, onCheckedChange = { quiet = it })
                            Text("Энэ төхөөрөмж дээр бооцооны статистикийг нуух")
                        }
                        if (recent.isNotEmpty()) {
                            Text("Сүүлийн 14 хоногт хариулсан ${recent.size} удаагаас ${recent.count { it.endsWith(":1") }} удаа бооцоо тавьсан.")
                            TextButton(onClick = { prefs.betPauseCheckIns = ""; checkIns = "" }) { Text("Тэмдэглэл арилгах") }
                        }
                    }
                }
                if (intentError) Text("Нээж чадсангүй.")
            }
        },
        confirmButton = {
            if (phase == "settings") TextButton(
                enabled = contact.isBlank() || number != null,
                onClick = {
                    prefs.betPauseAction = action
                    prefs.betPauseContact = number.orEmpty()
                    prefs.quietBetting = quiet
                    onQuietChanged(quiet)
                    restart()
                },
            ) { Text("Хадгалах") }
            else TextButton(onClick = onDismiss) {
                Text(if (phase == "check-in" && !saved) "Алгасах" else "Хаах")
            }
        },
        dismissButton = {
            if (phase == "pause") TextButton(onClick = { phase = "settings" }) { Text("Тохируулах") }
            if (phase == "settings") TextButton(onClick = ::restart) { Text("Буцах") }
        },
    )
}

private fun recentCheckIns(raw: String, now: Long): List<String> = raw.split(',').filter { entry ->
    val at = entry.substringBefore(':').toLongOrNull()
    at != null && at in (now - TWO_WEEKS)..now && entry.substringAfter(':') in setOf("0", "1")
}
