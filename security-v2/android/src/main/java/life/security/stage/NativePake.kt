package life.security.stage

internal object NativePake {
    init { System.loadLibrary("life_security_pake") }

    @JvmStatic external fun start(authentication: ByteArray): String
    @JvmStatic external fun finish(authentication: ByteArray, state: String, response: String): String
}
