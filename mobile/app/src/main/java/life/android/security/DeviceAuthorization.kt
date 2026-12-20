package life.android.security

import life.android.BuildConfig
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request

internal fun Request.Builder.withDeviceAuthorization(value: String): Request.Builder {
    if (!BuildConfig.SECURITY_V2) return header("x-mobile-secret", value)
    val target = build().url
    val hub = BuildConfig.SECURITY_V2_HUB.toHttpUrl()
    require(target.isHttps && target.host == hub.host && target.port == hub.port &&
        target.username.isEmpty() && target.password.isEmpty())
    if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
        require(target.encodedPath in setOf("/api/realtime/authorize", "/api/security-v2/vault-state",
            "/api/security-v2/shadow", "/api/security-v2/shadow-sms"))
    }
    require(value.matches(Regex("[A-Za-z0-9_-]{43}")))
    return header("Authorization", "Bearer $value")
}
