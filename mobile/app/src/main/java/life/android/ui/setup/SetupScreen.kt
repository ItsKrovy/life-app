package life.android.ui.setup

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import life.android.R
import life.android.data.LifeState
import life.android.data.DEFAULT_BASE_URL
import life.android.ui.components.Muted
import life.android.ui.theme.lifeColors

@Composable
fun SetupScreen(
    state: LifeState,
    onUnlock: (String, String) -> Unit,
    baseUrl: String,
    urlError: String?,
    guided: Boolean,
) {
    val colors = lifeColors
    var secret by remember { mutableStateOf("") }
    var visible by remember { mutableStateOf(false) }
    var server by rememberSaveable(baseUrl) { mutableStateOf(baseUrl) }
    val unlocking = state is LifeState.Unlocking
    val error = urlError ?: (state as? LifeState.UnlockFailed)?.message
    val wrong = (state as? LifeState.UnlockFailed)?.wrongSecret == true

    Box(
        Modifier
            .fillMaxSize()
            .background(colors.bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding(),
    ) {
        Box(
            Modifier
                .align(Alignment.TopEnd)
                .padding(top = 40.dp)
                .size(280.dp)
                .background(colors.accent.copy(alpha = 0.16f), CircleShape),
        )
        Box(
            Modifier
                .align(Alignment.BottomStart)
                .padding(bottom = 80.dp)
                .size(220.dp)
                .background(colors.accentStrong.copy(alpha = 0.10f), CircleShape),
        )
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp, vertical = 48.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Image(
                // Launcher mipmaps resolve to adaptive-icon XML, which painterResource cannot load.
                painter = painterResource(R.drawable.brand_photo),
                contentDescription = "Миний хувийн орон зайн лого",
                modifier = Modifier
                    .size(92.dp)
                    .clip(RoundedCornerShape(24.dp))
                    .background(androidx.compose.ui.graphics.Color(0xFF09090B)),
                contentScale = ContentScale.Crop,
            )
            Spacer(Modifier.height(20.dp))
            Text(
                "Миний хувийн орон зай",
                color = colors.text,
                fontSize = 28.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = (-0.5).sp,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(6.dp))
            Spacer(Modifier.height(12.dp))
            Muted(if (guided) "Алхам 1 / 6 · Life-тэй холбогдох" else "Life-тэй холбогдох")
            Spacer(Modifier.height(16.dp))
            OutlinedTextField(
                value = server,
                onValueChange = { server = it },
                label = { Text("Серверийн URL") },
                modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Uri),
                singleLine = true,
                enabled = !unlocking,
                isError = urlError != null,
            )
            if (server != DEFAULT_BASE_URL) {
                OutlinedButton(enabled = !unlocking, onClick = { server = DEFAULT_BASE_URL }) {
                    Text("Үндсэн сервер ашиглах")
                }
            }
            Spacer(Modifier.height(12.dp))
            OutlinedTextField(
                value = secret,
                onValueChange = { secret = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Гар утасны нууц түлхүүр") },
                placeholder = { Text("MOBILE_SECRET") },
                singleLine = true,
                enabled = !unlocking,
                isError = wrong,
                visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
                trailingIcon = {
                    IconButton(onClick = { visible = !visible }) {
                        Icon(
                            if (visible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = null,
                            tint = colors.muted,
                        )
                    }
                },
                keyboardOptions = KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Password, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { if (!unlocking && secret.isNotBlank()) onUnlock(secret, server) }),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = colors.accent,
                    unfocusedBorderColor = colors.border,
                    focusedLabelColor = colors.accent,
                    cursorColor = colors.accent,
                    errorBorderColor = colors.bad,
                    focusedTextColor = colors.text,
                    unfocusedTextColor = colors.text,
                ),
                shape = RoundedCornerShape(16.dp),
            )
            if (error != null) {
                Spacer(Modifier.height(10.dp))
                Text(
                    error,
                    color = colors.bad,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    textAlign = TextAlign.Center,
                )
            }
            Spacer(Modifier.height(18.dp))
            Button(
                onClick = { onUnlock(secret, server) },
                enabled = !unlocking && secret.isNotBlank(),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp),
                shape = RoundedCornerShape(16.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = colors.accentStrong,
                    contentColor = androidx.compose.ui.graphics.Color.White,
                    disabledContainerColor = colors.accentStrong.copy(alpha = 0.35f),
                ),
            ) {
                if (unlocking) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(20.dp),
                        color = androidx.compose.ui.graphics.Color.White,
                        strokeWidth = 2.dp,
                    )
                } else {
                    Text("Холболтыг шалгах", fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                }
            }
            Spacer(Modifier.height(28.dp))
            Muted("Холболт амжилттай болсны дараа нууц түлхүүрийг энэ утсанд шифрлэж хадгална.")
        }
    }
}
