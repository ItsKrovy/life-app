import unittest

from security_release import is_sensitive


class ReleasePolicyTests(unittest.TestCase):
    def test_sensitive_shared_sources_and_trust_configuration(self):
        for path in (
            ".github/workflows/r2-release-maintenance.yml",
            "mobile/app/src/main/java/life/android/security/SecuritySession.kt",
            "mobile/app/src/main/java/life/android/data/SecretStore.kt",
            "mobile/app/src/main/AndroidManifest.xml",
            "mobile/scripts/release.py",
            "mobile/app/build.gradle.kts",
            "security-v2/rust/Cargo.lock",
            "web/src/routes/api/kotlin.ts",
            "web/src/lib/auth-v2.server.ts",
            "web/src/lib/realtime-auth.server.ts",
            "web/src/lib/pusher.ts",
            "web/vercel.json",
            "mobile/app/src/main/java/life/android/realtime/LifePusher.kt",
            "shared/life-protocol/manifest.json",
        ):
            with self.subTest(path=path):
                self.assertTrue(is_sensitive(path))

    def test_ordinary_android_changes(self):
        for path in ("mobile/app/src/main/java/life/android/ui/spend/SpendScreen.kt", "mobile/app/src/main/res/drawable/logo.xml"):
            with self.subTest(path=path):
                self.assertFalse(is_sensitive(path))

    def test_windows_publishing_protects_session_native_library_and_packaging(self):
        self.assertTrue(is_sensitive("desktop-v2/Windows/SecuritySession.cs", "wpf"))
        self.assertTrue(is_sensitive("desktop-v2/installer/package.ps1", "wpf"))
        self.assertTrue(is_sensitive("desktop/src-tauri/src/native/security.rs", "tauri"))
        self.assertFalse(is_sensitive("desktop-v2/Themes/Light.xaml", "wpf"))
