package life.android

import kotlinx.serialization.json.Json
import life.android.data.LifeJson
import life.android.data.SmsSubmitter
import life.android.data.SmsPayload
import life.android.work.PendingSms
import life.android.security.VaultAccess
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import life.android.security.ShadowDocument
import life.android.sms.BankObservation
import org.junit.Assert.*
import org.junit.Test
import java.security.SecureRandom
import java.util.UUID

class ProtectedSmsTest {
    private fun parse(message: String) = BankObservation.parse(
        SmsPayload("fixture", "fixture", message, "2026-01-02T00:00:00Z"))

    @Test fun parseExactMinorUnitsAndSealOnly() {
        val debit = checkNotNull(parse("000*****00 has been debited with 7,890.25. Date: 2026-01-01. Remarks: FICTIONAL CAFE Balance: 987,654.32,"))
        assertFalse(debit.credited)
        assertEquals(789025L, debit.amountMinor)
        assertEquals(98765432L, debit.balanceMinor)
        val tdb = "TDB: Tanii 000 dansand 1,234.01 MNT orlogo hiigdej bolomjit uldegdel 3,215.04 bolloo. 01.02.26."
        val credit = checkNotNull(parse(tdb))
        assertTrue(credit.credited)
        assertEquals("2026-01-02", credit.date)
        assertEquals(123401L, credit.amountMinor)
        assertNull(parse(tdb.replace("orlogo", "zarlaga")))
        assertNull(parse(tdb.replace("01.02.26", "02.30.26")))
        assertNull(parse(tdb.replace("234.01", "234.009")))
        assertNull(parse("unknown"))
        val key = ByteArray(32).also(SecureRandom()::nextBytes)
        val account = UUID.randomUUID().toString()
        val payload = Json.encodeToString(debit).encodeToByteArray()
        val encrypted = ShadowDocument.sealSms(key, account, UUID.randomUUID().toString(), payload)
        val wire = Json.encodeToString(encrypted)
        assertFalse(wire.contains("FICTIONAL") || wire.contains("98765432") || wire.contains("debited"))
        assertArrayEquals(payload, encrypted.open(key, account))
    }

    @Test fun lockedQueueRetainsItsCiphertextAndRequiresAnExactReceipt() = runBlocking {
        val entry = PendingSms("https://localhost:8791", "fictional-device", "fictional-capture",
            SmsPayload("fixture", "fixture", "TDB: Tanii 000 dansand 1,234.01 MNT orlogo hiigdej bolomjit uldegdel 3,215.04 bolloo. 01.02.26.",
                "2026-01-02T00:00:00Z"), protectedBank = true)
        val message = Json.encodeToString(checkNotNull(BankObservation.parse(entry.payload))).encodeToByteArray()
        val vault = VaultAccess(this) { 100L }
        val operation = UUID.randomUUID().toString()
        val key = ByteArray(32).also(SecureRandom()::nextBytes)
        val account = UUID.randomUUID().toString()
        try {
            assertThrows(IllegalStateException::class.java) { vault.protectSms(operation, message, null) }
            vault.finish(vault.begin(), 5000, key.copyOf(), account)
            val record = vault.protectSms(operation, message, null)
            val stored = LifeJson.encodeToString(PendingSms.serializer(), entry.copy(sealed = record))
            val restored = LifeJson.decodeFromString(PendingSms.serializer(), stored)
            assertTrue(restored.protectedBank)
            assertEquals(record, restored.sealed)
            vault.lock()
            assertThrows(IllegalStateException::class.java) { vault.protectSms(operation, message, restored.sealed) }
            vault.finish(vault.begin(), 5000, key.copyOf(), account)
            assertEquals(record, vault.protectSms(operation, message, restored.sealed))
            assertThrows(IllegalStateException::class.java) { vault.protectSms(operation, byteArrayOf(0), restored.sealed) }

            var calls = 0
            val client = OkHttpClient.Builder().addInterceptor { chain ->
                val request = chain.request()
                assertEquals("https://localhost:8791/api/security-v2/shadow-sms", request.url.toString())
                assertEquals("POST", request.method)
                val body = Buffer().also { request.body!!.writeTo(it) }.readUtf8()
                assertEquals(record, Json.decodeFromString<ShadowDocument>(body))
                assertFalse(body.contains("TDB:") || body.contains("3,215") || body.contains("fixture"))
                val digest = if (++calls == 1) "wrong" else record.digest()
                val reply = Json.encodeToString(mapOf("operationId" to operation, "digest" to digest))
                Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                    .body(reply.toResponseBody()).build()
            }.build()
            val relay = SmsSubmitter(client)
            if (BuildConfig.SECURITY_V2_VAULT_PILOT) {
                assertTrue(relay.relayProtected("fixture", record) is SmsSubmitter.Result.Network)
                assertTrue(relay.relayProtected("fixture", record) is SmsSubmitter.Result.Accepted)
                assertEquals(2, calls)
            } else {
                assertThrows(IllegalStateException::class.java) { relay.relayProtected("fixture", record) }
                assertEquals(0, calls)
            }
        } finally { vault.lock(); key.fill(0); message.fill(0) }
        Unit
    }
}
