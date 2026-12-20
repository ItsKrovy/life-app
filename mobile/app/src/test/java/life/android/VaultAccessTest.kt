package life.android

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import life.android.data.LifeJson
import life.android.security.VaultAccess
import life.android.security.VaultInput
import life.android.security.VaultResponse
import life.android.security.WrappedVault
import life.android.security.unwrap
import life.android.security.deviceBinding
import life.securitylab.Vault
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.SecureRandom
import java.util.UUID
import javax.crypto.AEADBadTagException

@OptIn(ExperimentalCoroutinesApi::class)
class VaultAccessTest {
    private val random = SecureRandom()
    private fun bytes(size: Int = 32) = ByteArray(size).also(random::nextBytes)

    @Test
    fun webCryptoCredentialAndRecoveryWrappersOpenOnAndroid() {
        val json = checkNotNull(javaClass.getResourceAsStream("/vault-access.json"))
            .bufferedReader().use { it.readText() }
        val response = LifeJson.decodeFromString(VaultResponse.serializer(), json)
        val vault = checkNotNull(response.vault)
        val credential = VaultInput.Credential(" тест ", "LA1" + "-00000".repeat(8))
        val recovery = VaultInput.Recovery("LV1-" + Vault.encode(ByteArray(32)))
        val expected = ByteArray(32) { 7 }
        assertArrayEquals(expected, vault.unwrap(credential, response.salt))
        assertArrayEquals(expected, vault.unwrap(recovery, response.salt))
    }

    @Test
    fun credentialAndIndependentRecoveryOpenTheSameVaultAfterRewrap() {
        val account = UUID.randomUUID().toString()
        val secret = bytes(20).joinToString("") { "%02X".format(it) }.chunked(5).joinToString("-", prefix = "LA1-")
        val credential = VaultInput.Credential(Vault.encode(bytes()), secret)
        val salt = bytes(16)
        val key = bytes()
        val recovery = bytes()
        val normal = Vault.derive(credential.password, credential.secretKey, salt)
        val wrapped = Vault.seal(normal.unlock, Vault.Context("vault-key", account, "credential", 1, 3), key)
        val backup = Vault.seal(recovery, Vault.Context("vault-key", account, "recovery", 1, 1), key)
        val response = LifeJson.decodeFromString(VaultResponse.serializer(), """
            {"salt":"${Vault.encode(salt)}","vault":{"accountId":"$account","revision":3,
            "wrappedKey":"$wrapped","recoveryWrappedKey":"$backup"}}
        """.trimIndent())
        val vault = checkNotNull(response.vault)
        val recoveryInput = VaultInput.Recovery("LV1-" + Vault.encode(recovery))
        assertArrayEquals(key, vault.unwrap(credential, response.salt))
        assertArrayEquals(key, vault.unwrap(recoveryInput, response.salt))
        assertThrows(AEADBadTagException::class.java) {
            WrappedVault(account, 2, wrapped, backup).unwrap(credential, response.salt)
        }
        assertThrows(AEADBadTagException::class.java) {
            WrappedVault(UUID.randomUUID().toString(), 3, wrapped, backup).unwrap(recoveryInput, response.salt)
        }
        assertThrows(AEADBadTagException::class.java) {
            vault.unwrap(VaultInput.Recovery("LV1-" + Vault.encode(bytes())), response.salt)
        }
        assertThrows(IllegalArgumentException::class.java) {
            vault.unwrap(VaultInput.Recovery(Vault.encode(recovery)), response.salt)
        }
    }

    @Test
    fun trustedDeviceSurvivesBackgroundAndRestartsButCannotOutliveAccess() = runTest {
        val account = UUID.randomUUID().toString()
        val key = bytes()
        val opened = VaultAccess(this) { testScheduler.currentTime }
        val candidate = key.copyOf()
        var temporary: ByteArray? = null
        val reader = { key.copyOf().also { temporary = it } }
        opened.finish(opened.begin(), 900_000, candidate, account) { reader }
        assertTrue(candidate.all { it == 0.toByte() })
        opened.pause()
        advanceTimeBy(301_000)
        assertTrue(opened.isUnlocked.value && opened.remembered)
        val operation = UUID.randomUUID().toString()
        val payload = "fixture".encodeToByteArray()
        val sms = opened.protectSms(operation, payload, null)
        assertTrue(checkNotNull(temporary).all { it == 0.toByte() })
        opened.lock()
        val restored = VaultAccess(this) { testScheduler.currentTime }
        val ticket = restored.begin()
        restored.finish(ticket, 900_000, reader(), account) { reader }
        restored.pause()
        assertTrue(restored.protectSms(operation, payload, sms) === sms)
        advanceTimeBy(599_000)
        runCurrent()
        assertFalse(restored.isUnlocked.value)
        assertTrue(runCatching { restored.protectSms(operation, payload, sms) }.isFailure)
        val next = restored.begin()
        restored.finish(next, 1_800_000, reader(), account) { reader }
        restored.lockIfCurrent(ticket)
        assertTrue(restored.isUnlocked.value)
        restored.lock()
        var stored = false
        assertTrue(runCatching { restored.finish(next, 1_800_000, reader(), account) {
            stored = true
            reader
        } }.isFailure)
        assertFalse(stored || restored.isUnlocked.value)
    }

    @Test
    fun savedUnlockIsBoundToDeviceOriginsAndCurrentWrapper() {
        val id = UUID.randomUUID().toString()
        val record = WrappedVault(id, 1, "first", "recovery")
        fun binding(v: WrappedVault = record, device: String = "one", issuer: String = "issuer", hub: String = "hub",
            publicKey: String = "public", salt: String = "salt") = v.deviceBinding(issuer, hub, device, publicKey, salt)
        val expected = binding()
        assertArrayEquals(expected, binding())
        listOf(binding(device = "other"), binding(issuer = "other"), binding(hub = "other"), binding(publicKey = "new"),
            binding(salt = "other"), binding(WrappedVault(id, 2, "first", "recovery")),
            binding(WrappedVault(id, 1, "changed", "recovery")),
            binding(WrappedVault(UUID.randomUUID().toString(), 1, "first", "recovery"))).forEach {
            assertFalse(expected.contentEquals(it))
        }
    }

    @Test
    fun vaultLocksAfterFiveMinutesOrEarlierSessionExpiry() = runTest {
        val vault = VaultAccess(this) { testScheduler.currentTime }
        val candidate = bytes()
        vault.finish(vault.begin(), 900_000, candidate)
        assertTrue(candidate.all { it == 0.toByte() })
        advanceTimeBy(299_999)
        assertTrue(vault.isUnlocked.value)
        advanceTimeBy(1)
        runCurrent()
        assertFalse(vault.isUnlocked.value)
        vault.finish(vault.begin(), 300_010, bytes())
        assertTrue(vault.isUnlocked.value)
        advanceTimeBy(10)
        runCurrent()
        assertFalse(vault.isUnlocked.value)
    }

    @Test
    fun encryptedDashboardIsAvailableOnlyForTheOpeningSession() = runTest {
        if (!BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) return@runTest
        val payload = checkNotNull(javaClass.getResourceAsStream("/dashboard.json")).bufferedReader().use { it.readText() }
        val snapshot = life.android.security.decodeDashboard(payload)
        assertTrue(snapshot.spend.todayTotal == 12.25 && snapshot.spend.transactions.single().note.contains("тест"))
        assertTrue(snapshot.savings != null && snapshot.bills != null)
        val vault = VaultAccess(this) { testScheduler.currentTime }
        val ticket = vault.begin()
        vault.finish(ticket, 10_000, bytes(), UUID.randomUUID().toString())
        vault.present(ticket, snapshot)
        assertTrue(vault.dashboard.value is life.android.data.LifeState.Ready)
        vault.loadFailed(ticket, "offline")
        assertTrue((vault.dashboard.value as life.android.data.LifeState.Ready).snapshot === snapshot)
        advanceTimeBy(10_000)
        runCurrent()
        assertTrue(vault.dashboard.value == life.android.data.LifeState.Booting)
        vault.finish(vault.begin(), 20_000, bytes(), UUID.randomUUID().toString())
        assertTrue(runCatching { vault.present(ticket, snapshot) }.isFailure)
        assertTrue(vault.dashboard.value == life.android.data.LifeState.Booting)
        vault.lock()
    }

    @Test
    fun lockInvalidatesInFlightDerivationAndRejectsExpiredSessions() = runTest {
        val vault = VaultAccess(this) { testScheduler.currentTime }
        val stale = vault.begin()
        vault.lock()
        val late = bytes()
        assertTrue(runCatching { vault.finish(stale, 900_000, late) }.isFailure)
        assertTrue(late.all { it == 0.toByte() })
        assertTrue(runCatching { vault.finish(vault.begin(), 0, bytes()) }.isFailure)
        assertTrue(runCatching { vault.finish(vault.begin(), 1000, bytes(31)) }.isFailure)
        assertFalse(vault.isUnlocked.value)
        vault.finish(vault.begin(), 900_000, bytes())
        vault.lock()
        assertFalse(vault.isUnlocked.value)
    }
}
