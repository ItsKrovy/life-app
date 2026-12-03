package life.android.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class ReleaseFeedTest {
    private val digest = "a".repeat(64)
    private val manifest = """{"schema":1,"versionName":"2.0.55","versionCode":20001,"size":100,"sha256":"$digest","runId":"123"}"""

    @Test
    fun recoveryMetadataLeavesTheCurrentApkPathIntact() {
        val previous = """{"versionName":"2.0.54","versionCode":19901,"sha256":"${"b".repeat(64)}"}"""
        val published = manifest.dropLast(1) + ""","previous":$previous}"""
        assertEquals(AndroidRelease.parse(manifest), AndroidRelease.parse(published))
    }

    @Test
    fun manifestResolvesOnlyToAnImmutableApkPath() {
        assertEquals("packages/20001/$digest/Life-2.0.55.apk", AndroidRelease.parse(manifest).path)
        assertThrows(IllegalArgumentException::class.java) {
            AndroidRelease.parse(manifest.replace("2.0.55", "../other.apk"))
        }
        assertThrows(IllegalArgumentException::class.java) {
            AndroidRelease.parse(manifest.replace(digest, "b".repeat(63)))
        }
        assertThrows(IllegalArgumentException::class.java) {
            AndroidRelease.parse(manifest.replace("20001", "-1"))
        }
    }
}
