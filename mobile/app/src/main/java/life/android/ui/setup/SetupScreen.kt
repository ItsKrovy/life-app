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
    onUnlock: (String) -> Unit,
    baseUrl: String,
    onUseProduction: () -> Unit,
) {
    val colors = lifeColors
    var secret by rememberSaveable { mutableStateOf("") }
    var visible by rememberSaveable { mutableStateOf(false) }
    var server by rememberSaveable(baseUrl) { mutableStateOf(baseUrl) }
    val unlocking = state is LifeState.Unlocking
    val error = (state as? LifeState.UnlockFailed)?.message
    val wrong = (state as? LifeState.UnlockFailed)?.wrongSecret == true

    Box(
        Modifier
            .fillMaxSize()
            .background(colors.bg)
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
            Text(
                "Зарлага, нийлмэл хүүтэй хадгаламжийн бүртгэл",
                color = colors.muted,
                fontSize = 14.sp,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(32.dp))
            Text(
                "Гар утасны нууцыг нэг удаа хавсаргана. Энэ нь EncryptedSharedPreferences-д хадгалагдаж, x-mobile-secret-ээр илгээгддэг - хэзээ ч бүртгэгдээгүй, хэзээ ч APK-д илгээгдээгүй.",
                color = colors.soft,
                fontSize = 13.sp,
                lineHeight = 18.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(horizontal = 8.dp),
            )
            Spacer(Modifier.height(22.dp))
            if (server != DEFAULT_BASE_URL) {
                Muted("Сервер: ${server}")
                OutlinedButton(
                    enabled = !unlocking,
                    onClick = {
                        onUseProduction()
                        server = DEFAULT_BASE_URL
                    },
                ) { Text("Үндсэн сервер ашиглах") }
                Spacer(Modifier.height(12.dp))
            }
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
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onUnlock(secret) }),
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
                onClick = { onUnlock(secret) },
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
                    Text("Нээх", fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                }
            }
            Spacer(Modifier.height(28.dp))
            Muted("Арилжааг банкны SMS-аас бүртгэдэг; мөн та вэб төв дээр зарцуулсан зардлыг бүртгэж болно. Хэрэв та тохируулга дээр нэвтрэх бол зөвхөн SMS-ийг дамжуулдаг.")
        }
    }
}
