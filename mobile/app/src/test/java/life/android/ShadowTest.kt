package life.android

import kotlinx.serialization.json.Json
import life.android.security.ShadowDocument
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.security.SecureRandom
import javax.crypto.AEADBadTagException

class ShadowTest {
    private val account = "11111111-2222-4333-8444-555555555555"

    @Test fun privateWorkspaceCannotBeReplacedByMirror() {
        val bytes = checkNotNull(javaClass.getResourceAsStream("/shadow-private.json")).bufferedReader().use { it.readText() }
        val privateCopy = Json.decodeFromString<ShadowDocument>(bytes)
        val key = ByteArray(32) { 7 }
        assertArrayEquals("Life · private".encodeToByteArray(), privateCopy.open(key, account))
        assertThrows(AEADBadTagException::class.java) { privateCopy.copy(recordId = "life").open(key, account) }
        assertThrows(IllegalArgumentException::class.java) { ShadowDocument.seal(key, account, byteArrayOf(1), privateCopy) }
    }

    @Test fun webCryptoAndMultipart() {
        val bytes = checkNotNull(javaClass.getResourceAsStream("/shadow.json")).bufferedReader().use { it.readText() }
        val sample = Json.decodeFromString<ShadowDocument>(bytes)
        assertArrayEquals("Life · туршилт".encodeToByteArray(), sample.open(ByteArray(32) { 7 }, account))
        val random = SecureRandom()
        val key = ByteArray(32).also(random::nextBytes)
        val data = ByteArray(131_073).also(random::nextBytes)
        val head = ShadowDocument.seal(key, account, data, sample)
        assertArrayEquals(data, head.open(key, account))
        for (bad in listOf(head.copy(parts = head.parts.dropLast(1)), head.copy(previous = "b".repeat(64)),
            head.copy(parts = head.parts.reversed()), head.copy(operationId = "interop-shadow-0002"))) {
            assertThrows(AEADBadTagException::class.java) { bad.open(key, account) }
        }
    }
}
