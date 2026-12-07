package life.android.security

import android.content.Intent
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import life.android.ui.theme.LifeTheme

@Composable
internal fun SecurityGate(activity: ComponentActivity, session: SecuritySession, state: SecurityState) {
    val scope = rememberCoroutineScope()
    var pairing by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var secretKey by remember { mutableStateOf("") }
    var device by remember { mutableStateOf("") }
    LifeTheme {
        Surface {
            Column(
                Modifier.safeDrawingPadding().fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Text("Life · Бүртгэлийн хамгаалалт", style = MaterialTheme.typography.headlineMedium)
                when (state) {
                    SecurityState.Checking -> {
                        Text("Баталгаажуулж байна.")
                        LinearProgressIndicator(Modifier.fillMaxWidth())
                    }
                    is SecurityState.Unavailable -> {
                        Text(state.message)
                        Button(onClick = { scope.launch { session.resume() } }) { Text("Дахин шалгах") }
                        TextButton(onClick = { activity.finishAndRemoveTask() }) { Text("Гарах") }
                    }
                    is SecurityState.Locked -> {
                        Text(state.message)
                        if (state.googleAccountDenied) {
                            Text("Life түгжээтэй байна. Зөвшөөрөгдсөн Google хаяг байхгүй бол аппыг устгана уу.")
                        }
                        OutlinedTextField(pairing, { if (it.length <= 43) pairing = it },
                            label = { Text("Google холбох код (анхны бүртгэлд)") }, singleLine = true,
                            visualTransformation = PasswordVisualTransformation())
                        Button(onClick = {
                            val code = pairing.trim()
                            pairing = ""
                            scope.launch { session.verifyGoogle(activity, code) }
                        }) { Text("Google хаяг сонгох") }
                        if (!state.googleAccountDenied) {
                            TextButton(onClick = { scope.launch { session.resume() } }) { Text("Дахин шалгах") }
                        }
                        TextButton(onClick = { scope.launch { session.signOut() } }) { Text("Төхөөрөмжийн сессээс гарах") }
                        TextButton(onClick = {
                            activity.startActivity(Intent(Intent.ACTION_DELETE, Uri.parse("package:${activity.packageName}")))
                        }) { Text("Апп устгах") }
                        TextButton(onClick = { activity.finishAndRemoveTask() }) { Text("Гарах") }
                    }
                    SecurityState.GoogleVerified -> {
                        Text("Google хаяг баталгаажлаа. Life бүртгэлээр үргэлжлүүлнэ үү.")
                        SecretField(password, { if (it.length <= 1024) password = it }, "Нууц үг")
                        SecretField(secretKey, { if (it.length <= 51) secretKey = it }, "Secret Key")
                        SecretField(device, { if (it.length <= 43) device = it }, "Төхөөрөмж зөвшөөрөх код")
                        Button(
                            enabled = password.isNotEmpty() && secretKey.isNotEmpty() && device.length == 43,
                            onClick = {
                                val entered = password
                                val key = secretKey
                                val grant = device.trim()
                                password = ""
                                secretKey = ""
                                device = ""
                                scope.launch { session.signIn(entered, key, grant) }
                            },
                        ) { Text("Нэвтрэх") }
                        TextButton(onClick = { scope.launch { session.chooseAnother() } }) { Text("Өөр Google хаяг сонгох") }
                    }
                    is SecurityState.Active -> Unit
                }
            }
        }
    }
}

@Composable
private fun SecretField(value: String, onChange: (String) -> Unit, label: String) {
    OutlinedTextField(value, onChange, label = { Text(label) }, singleLine = true,
        visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
}
