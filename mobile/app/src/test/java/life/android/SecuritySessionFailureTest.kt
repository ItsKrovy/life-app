package life.android

import life.android.security.AuthorityFailure
import life.android.security.AuthorityNetworkFailure
import life.android.security.isIssuerOutage
import life.android.security.SecuritySession
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import javax.net.ssl.SSLHandshakeException

class SecuritySessionFailureTest {
    @Test
    fun aRejectedAccessOrSpentChallengeDoesNotEraseTheRenewalCredential() {
        for (path in listOf("me", "device/resume/start", "device/resume/finish")) {
            assertFalse(path, AuthorityFailure(401, "authentication_failed", path).rejectsRenewal)
            assertFalse(path, AuthorityFailure(403, "google_reverification_required", path).requiresGoogle)
        }
        for (path in listOf("session/refresh", "device/trust")) {
            assertTrue(path, AuthorityFailure(401, "authentication_failed", path).rejectsRenewal)
            assertFalse(path, AuthorityFailure(401, "invalid_response", path).rejectsRenewal)
            assertFalse(path, AuthorityFailure(404, "not_found", path).rejectsRenewal)
            assertFalse(path, AuthorityFailure(503, "authentication_failed", path).rejectsRenewal)
        }
        assertTrue(AuthorityFailure(403, "google_reverification_required", "session/refresh").requiresGoogle)
        assertFalse(AuthorityFailure(403, "google_reverification_required", "device/trust").requiresGoogle)
    }

    @Test
    fun recognizesIssuerAndNetworkOutages() {
        assertTrue(AuthorityFailure(429, "try_again_later").isIssuerOutage())
        assertTrue(AuthorityFailure(503, "authority_unavailable").isIssuerOutage())
        assertTrue(AuthorityFailure(502, "invalid_response").isIssuerOutage())
        assertTrue(AuthorityNetworkFailure(SocketTimeoutException()).isIssuerOutage())
        assertTrue(AuthorityNetworkFailure(UnknownHostException()).isIssuerOutage())
    }

    @Test
    fun aShortIssuerCappedGrantDoesNotScheduleAnImmediateRefreshLoop() {
        assertEquals(780_000L, SecuritySession.renewalDelay(901_000L, 1_000L))
        assertEquals(60_000L, SecuritySession.renewalDelay(61_000L, 1_000L))
        assertEquals(0L, SecuritySession.renewalDelay(1_000L, 1_001L))
    }

    @Test
    fun rejectsAuthorizationDenialsAndUntrustedResponses() {
        assertFalse(AuthorityFailure(401, "authentication_failed").isIssuerOutage())
        assertFalse(AuthorityFailure(401, "invalid_response").isIssuerOutage())
        assertFalse(AuthorityFailure(403, "google_reverification_required").isIssuerOutage())
        assertFalse(AuthorityFailure(403, "unauthorized").isIssuerOutage())
        assertFalse(AuthorityFailure(200, "invalid_response").isIssuerOutage())
        assertFalse(SSLHandshakeException("issuer certificate validation failed").isIssuerOutage())
        assertFalse(IOException("local credential store failure").isIssuerOutage())
    }
}
