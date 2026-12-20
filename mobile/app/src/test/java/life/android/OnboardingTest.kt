package life.android

import life.android.data.OnboardingState
import life.android.data.SetupStep
import life.android.data.SmsSubmitter
import life.android.data.SmsSubmitter.CredentialStatus
import life.android.ui.setup.FeatureAccess
import life.android.ui.setup.SmsRelayStatus
import life.android.ui.setup.smsStatus
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class OnboardingTest {
    private val granted = FeatureAccess(true, true, true, true, true, true, true, true, false)

    @Test
    fun newSessionStartsWithSmsAndExistingUserCanOpenAReview() {
        assertEquals(SetupStep.SMS, OnboardingState.initial(false).step)
        assertNull(OnboardingState.initial(true).step)
        assertEquals(SetupStep.SMS, OnboardingState().step)
    }

    @Test
    fun skippedStepsCanBeRevisitedAndDoNotBlockCompletion() {
        val saved = OnboardingState.initial(false).next(skip = true)
        val restored = OnboardingState(saved.step, saved.skipped)
        assertEquals(SetupStep.NOTIFICATIONS, restored.step)
        assertEquals(setOf(SetupStep.SMS), restored.skipped)
        assertFalse(SetupStep.SMS in restored.back().next().skipped)
        assertEquals(SetupStep.CONNECTION, restored.back().back().step)
        assertNull(restored.next(true).next(true).next(true).next().step)
    }

    @Test
    fun relayAccountsForIndependentPermissionsAndRevocation() {
        fun status(access: FeatureAccess, balance: Boolean = true) =
            smsStatus(true, true, true, true, access, CredentialStatus.Valid, balance)
        assertEquals(SmsRelayStatus.Operational, status(granted))
        assertEquals(SmsRelayStatus.MissingReceive, status(granted.copy(receiveSms = false)))
        assertEquals(SmsRelayStatus.MissingRead, status(granted.copy(readSms = false)))
        assertEquals(SmsRelayStatus.Operational, status(granted.copy(readSms = false), balance = false))
    }

    @Test
    fun relayRequiresCredentialsAndAuthenticatedBackend() {
        assertEquals(SmsRelayStatus.Disabled, smsStatus(false, true, true, true, granted, CredentialStatus.Valid, true))
        assertEquals(SmsRelayStatus.MissingCredential, smsStatus(true, false, true, true, granted, CredentialStatus.Unchecked, false))
        assertEquals(SmsRelayStatus.Unavailable, smsStatus(true, true, true, false, granted, CredentialStatus.Valid, false))
        assertEquals(SmsRelayStatus.Unverified, smsStatus(true, true, true, true, granted, CredentialStatus.Unsupported, false))
        assertEquals(SmsRelayStatus.Rejected, smsStatus(true, true, true, true, granted, CredentialStatus.Rejected, false))
    }

    @Test
    fun smsCredentialCheckUsesAnEmptyHeadRequestAndDetectsOldServers() {
        MockWebServer().use { server ->
            server.enqueue(MockResponse().setResponseCode(204).addHeader("X-Life-Sms-Check", "1"))
            server.enqueue(MockResponse().setResponseCode(401).addHeader("X-Life-Sms-Check", "1"))
            server.enqueue(MockResponse().setResponseCode(200))
            val submitter = SmsSubmitter()
            val url = server.url("/").toString().trimEnd('/')
            if (BuildConfig.SECURITY_V2_ENCRYPTED_ONLY) {
                assertEquals(CredentialStatus.Unsupported, submitter.checkCredential(url, "test-secret"))
                assertEquals(0, server.requestCount)
                return
            }
            assertEquals(CredentialStatus.Valid, submitter.checkCredential(url, "test-secret"))
            assertEquals(CredentialStatus.Rejected, submitter.checkCredential(url, "rejected"))
            assertEquals(CredentialStatus.Unsupported, submitter.checkCredential(url, "old-server"))
            val request = server.takeRequest()
            assertEquals("HEAD", request.method)
            assertEquals("/api", request.path)
            assertEquals("test-secret", request.getHeader("x-sms-secret"))
            assertEquals(0L, request.bodySize)
        }
    }
}
