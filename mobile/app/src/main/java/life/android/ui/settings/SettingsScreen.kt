package life.android.ui.settings

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import life.android.R
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import life.android.BuildConfig
import life.android.data.LifeState
import life.android.notify.BatteryExemption
import life.android.data.DEFAULT_BASE_URL
import life.android.data.LOCAL_EMULATOR_URL
import life.android.data.LiveStatus
import life.android.data.formatStamp
import life.android.ui.LifeViewModel
import life.android.ui.components.Eyebrow
import life.android.ui.components.LifeCard
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

@Composable
fun SettingsScreen(
    vm: LifeViewModel,
    state: LifeState,
    dark: Boolean,
) {
    val colors = lifeColors
    val prefs = vm.prefs
    val context = LocalContext.current
    var url by rememberSaveable(prefs.baseUrl) { mutableStateOf(prefs.baseUrl) }
    var notifs by rememberSaveable { mutableStateOf(prefs.notificationsEnabled) }
    var billReminders by rememberSaveable { mutableStateOf(prefs.billRemindersEnabled) }
    var listen by rememberSaveable { mutableStateOf(prefs.keepListening) }
    var smsToggle by rememberSaveable { mutableStateOf(prefs.smsSubmitEnabled) }
    var smsSenders by rememberSaveable { mutableStateOf(prefs.smsAllowedSenders) }
    var savedSmsSenders by rememberSaveable { mutableStateOf(prefs.smsAllowedSenders) }
    var smsSecret by rememberSaveable { mutableStateOf("") }
    var smsVisible by rememberSaveable { mutableStateOf(false) }
    var smsSaved by remember { mutableStateOf(vm.smsSecretSet) }
    var smsGranted by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECEIVE_SMS) ==
                PackageManager.PERMISSION_GRANTED,
        )
    }
    var smsReadGranted by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) ==
                PackageManager.PERMISSION_GRANTED,
        )
    }
    val lifecycleOwner = LocalLifecycleOwner.current
    var unrestricted by remember { mutableStateOf(BatteryExemption.isUnrestricted(context)) }
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                unrestricted = BatteryExemption.isUnrestricted(context)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    val batteryPrompt = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { unrestricted = BatteryExemption.isUnrestricted(context) }
    val smsPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { granted ->
        smsGranted = granted[Manifest.permission.RECEIVE_SMS] == true ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECEIVE_SMS) ==
            PackageManager.PERMISSION_GRANTED
        smsReadGranted = granted[Manifest.permission.READ_SMS] == true ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) ==
            PackageManager.PERMISSION_GRANTED
    }
    val ready = state as? LifeState.Ready
    val snapshot = ready?.snapshot
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("Settings", color = colors.text, fontSize = 28.sp, fontWeight = FontWeight.Bold)
        life.android.desktop.DesktopControls(vm)

        LifeCard {
            Eyebrow("Connection")
            Spacer(Modifier.height(8.dp))
            Text(
                when (ready?.live) {
                    LiveStatus.Live -> "Realtime · Pusher connected"
                    LiveStatus.Connecting -> "Connecting to Pusher…"
                    LiveStatus.Manual -> "Live updates unavailable · refresh to sync"
                    LiveStatus.Offline -> "Offline"
                    null -> "Not connected"
                },
                color = colors.text,
                fontWeight = FontWeight.SemiBold,
            )
            snapshot?.let {
                Muted("Last snapshot ${formatStamp(it.generatedAt)}")
                Muted("Channel ${it.realtime.channel} · event ${it.realtime.event}")
            }
        }

        LifeCard {
            Eyebrow("Server")
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = url,
                onValueChange = { url = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Base URL") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = colors.accent,
                    unfocusedBorderColor = colors.border,
                    focusedTextColor = colors.text,
                    unfocusedTextColor = colors.text,
                ),
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { url = DEFAULT_BASE_URL }) {
                    Text("Production")
                }
                OutlinedButton(onClick = { url = LOCAL_EMULATOR_URL }) {
                    Text("Emulator (local)")
                }
            }
            Spacer(Modifier.height(8.dp))
            Button(
                onClick = {
                    vm.setBaseUrl(url)
                    vm.refresh()
                },
                colors = ButtonDefaults.buttonColors(containerColor = colors.accentStrong, contentColor = androidx.compose.ui.graphics.Color.White),
            ) { Text("Save & refresh") }
            Spacer(Modifier.height(6.dp))
            Muted("Production is the normal server. Emulator is for Android emulator development on a computer. Changing servers takes effect when you save and requires signing in again.")
        }

        LifeCard {
            ToggleRow("Dark theme", "Matches the web hub’s night look", dark) { vm.setDark(it) }
            ToggleRow(
                "In-app expense banner",
                "Show new expenses in the app for 3 seconds. Live totals update silently.",
                notifs,
            ) {
                notifs = it
                vm.setNotifications(it)
            }
            ToggleRow("Bill reminders", "8:00 AM the day before, using your phone’s timezone", billReminders) {
                billReminders = it
                vm.setBillReminders(it)
            }
            if (billReminders) {
                Muted("Bills sync in the background. Reminders also work from the last synced copy while offline.")
                if (Build.VERSION.SDK_INT >= 31) {
                    val alarmManager = context.getSystemService(android.app.AlarmManager::class.java)
                    Muted(if (alarmManager.canScheduleExactAlarms()) "Exact reminder timing is allowed." else "Allow Alarms & reminders for 8:00 AM delivery. Otherwise Android may delay reminders.")
                    OutlinedButton(onClick = {
                        context.startActivity(android.content.Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            android.net.Uri.parse("package:${context.packageName}")))
                    }) { Text("Alarms & reminders") }
                }
                OutlinedButton(onClick = {
                    context.startActivity(android.content.Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, context.packageName))
                }) { Text("Notification permissions") }
            }
            ToggleRow(
                "Keep listening",
                "Status notification with live totals so you don’t have to open the app",
                listen,
            ) {
                listen = it
                vm.setKeepListening(it)
            }
            if (unrestricted) {
                Muted("Unrestricted battery use is on.")
            } else {
                Muted("Android can still sleep this app. Allow unrestricted battery so listening stays up.")
                OutlinedButton(onClick = {
                    runCatching { batteryPrompt.launch(BatteryExemption.requestIntent(context)) }
                }) { Text("Allow unrestricted battery") }
            }
            if (Build.VERSION.SDK_INT >= 33 && !vm.notifier.canPost()) {
                Muted("Notification permission is off — enable it in system settings.")
            }
        }

        LifeCard {
            Eyebrow("Bank SMS relay")
            Spacer(Modifier.height(8.dp))
            Muted("Automatically forwards SMS from your allowed senders. Off by default; requires both secrets. Refresh balance on the web also needs inbox read.")
            ToggleRow(
                "Relay bank SMS",
                when {
                    smsGranted && smsReadGranted -> "Listening + inbox read"
                    smsGranted -> "Listening — grant Read SMS for Refresh balance"
                    else -> "SMS permission not granted"
                },
                smsToggle,
            ) {
                smsToggle = it
                vm.setSmsSubmit(it)
                if (it && (!smsGranted || !smsReadGranted)) {
                    smsPermission.launch(
                        arrayOf(Manifest.permission.RECEIVE_SMS, Manifest.permission.READ_SMS),
                    )
                }
            }
            if (!smsGranted || !smsReadGranted) {
                Muted("Grant SMS access so the relay can receive messages and Refresh balance can read the latest bank SMS.")
            }
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = smsSenders,
                onValueChange = { smsSenders = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Allowed senders") },
                placeholder = { Text("132525, GolomtBank") },
                minLines = 2,
                maxLines = 4,
                shape = RoundedCornerShape(14.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = colors.accent,
                    unfocusedBorderColor = colors.border,
                    focusedTextColor = colors.text,
                    unfocusedTextColor = colors.text,
                ),
            )
            Muted("Separate numbers or sender names with commas or new lines. Matches the full sender, ignoring case, spaces and punctuation. An empty list blocks all SMS uploads.")
            Button(
                onClick = {
                    vm.setSmsAllowedSenders(smsSenders)
                    smsSenders = prefs.smsAllowedSenders
                    savedSmsSenders = smsSenders
                },
                enabled = smsSenders.trim() != savedSmsSenders,
                colors = ButtonDefaults.buttonColors(
                    containerColor = colors.accentStrong,
                    contentColor = androidx.compose.ui.graphics.Color.White,
                ),
            ) { Text(if (smsSenders.trim() == savedSmsSenders) "Senders saved" else "Save senders") }
            Muted("This list stays on this phone and also limits Refresh balance. For electricity replies, add 137004.")
            snapshot?.spend?.settings?.smsSender?.takeIf { it.isNotBlank() }?.let { sender ->
                Muted("Preferred sender for web balance refresh: $sender. It must also be allowed above.")
            }
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = smsSecret,
                onValueChange = { smsSecret = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text(if (smsSaved) "SMS secret · saved" else "SMS secret") },
                placeholder = { Text("SMS_SECRET") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                visualTransformation = if (smsVisible) VisualTransformation.None else PasswordVisualTransformation(),
                trailingIcon = {
                    IconButton(onClick = { smsVisible = !smsVisible }) {
                        Icon(
                            if (smsVisible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = null,
                            tint = colors.muted,
                        )
                    }
                },
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = colors.accent,
                    unfocusedBorderColor = colors.border,
                    focusedTextColor = colors.text,
                    unfocusedTextColor = colors.text,
                ),
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        vm.saveSmsSecret(smsSecret)
                        smsSecret = ""
                        smsSaved = true
                    },
                    enabled = smsSecret.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accentStrong,
                        contentColor = androidx.compose.ui.graphics.Color.White,
                    ),
                ) { Text("Save secret") }
                OutlinedButton(
                    onClick = {
                        vm.clearSmsSecret()
                        smsSaved = false
                    },
                    enabled = smsSaved,
                ) { Text("Clear") }
            }
            Spacer(Modifier.height(6.dp))
            Muted("Requires SMS_SECRET and a completed MOBILE_SECRET setup. The server dedups identical messages, so MacroDroid can stay on as a backup.")
        }

        LifeCard {
            Eyebrow("Secret")
            Spacer(Modifier.height(8.dp))
            Muted("If the server rotates MOBILE_SECRET, clear it here and paste the new value.")
            Spacer(Modifier.height(10.dp))
            Button(
                onClick = { vm.clearSecret() },
                colors = ButtonDefaults.buttonColors(containerColor = colors.bad, contentColor = androidx.compose.ui.graphics.Color.White),
            ) { Text("Clear secret") }
        }

        LifeCard {
            Eyebrow("About")
            Spacer(Modifier.height(8.dp))
            Image(
                painterResource(R.drawable.brand_photo),
                contentDescription = "My Personal Space logo",
                modifier = Modifier.size(56.dp).clip(RoundedCornerShape(14.dp)),
            )
            Text("My Personal Space ${BuildConfig.VERSION_NAME}", color = colors.text, fontWeight = FontWeight.SemiBold)
            Muted("Android client for My Personal Space. Currency ₮ · snapshot v1.")
            snapshot?.spend?.archives?.size?.let { Muted("$it archived cycle${if (it == 1) "" else "s"} on the server") }
        }
        Spacer(Modifier.height(28.dp))
    }
}

@Composable
private fun ToggleRow(title: String, sub: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    val colors = lifeColors
    Row(
        Modifier.fillMaxWidth().padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, color = colors.text, fontWeight = FontWeight.Medium)
            Muted(sub)
        }
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            colors = SwitchDefaults.colors(
                checkedTrackColor = colors.accentStrong,
                checkedThumbColor = androidx.compose.ui.graphics.Color.White,
            ),
        )
    }
}
