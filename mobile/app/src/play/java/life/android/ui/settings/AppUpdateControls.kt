package life.android.ui.settings

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import life.android.ui.components.Muted
import life.android.update.AppUpdates
import life.android.update.PlayUpdateStatus

@Composable
internal fun AppUpdatePrompt(updates: AppUpdates) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) {
        updates.updateResult(it.resultCode)
    }
    LaunchedEffect(updates, lifecycle, launcher) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            updates.state.collect { state ->
                if (state.status == PlayUpdateStatus.Available) {
                    updates.download(launcher, automatic = true) { lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) }
                }
            }
        }
    }
}

@Composable
internal fun UpdateStatusText(updates: AppUpdates) {
    val state by updates.state.collectAsStateWithLifecycle()
    val status = when (state.status) {
        PlayUpdateStatus.Idle -> "Google Play удирдана"
        PlayUpdateStatus.Checking -> "Шалгаж байна…"
        PlayUpdateStatus.Current -> "Шинэ хувилбар алга"
        PlayUpdateStatus.Available -> "Шинэ хувилбар бэлэн"
        PlayUpdateStatus.Downloading -> "Арын горимд татаж байна…"
        PlayUpdateStatus.Downloaded -> "Шинэ хувилбар суулгахад бэлэн"
        PlayUpdateStatus.Installing -> "Суулгаж байна…"
        PlayUpdateStatus.Declined -> "Энэ хувилбарыг хойшлуулсан"
        PlayUpdateStatus.Unavailable -> "Google Play-ээс шалгана уу"
    }
    Muted("Шинэчлэл · $status")
}

@Composable
internal fun AppUpdateControls(updates: AppUpdates) {
    val state by updates.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) {
        updates.updateResult(it.resultCode)
    }
    UpdateStatusText(updates)
    when (state.status) {
        PlayUpdateStatus.Available, PlayUpdateStatus.Declined ->
            OutlinedButton(onClick = { updates.download(launcher) }) { Text("Шинэчлэл татах") }
        PlayUpdateStatus.Downloaded ->
            OutlinedButton(onClick = updates::complete) { Text("Шинэчлээд дахин нээх") }
        PlayUpdateStatus.Idle, PlayUpdateStatus.Current, PlayUpdateStatus.Unavailable -> {
            OutlinedButton(onClick = { updates.query() }) { Text("Шинэчлэл шалгах") }
            if (state.status == PlayUpdateStatus.Unavailable) {
                OutlinedButton(onClick = {
                    val store = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=${context.packageName}"))
                    runCatching { context.startActivity(store) }.onFailure {
                        val web = Uri.parse("https://play.google.com/store/apps/details?id=${context.packageName}")
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, web)) }
                    }
                }) { Text("Google Play нээх") }
            }
        }
        else -> Unit
    }
}
