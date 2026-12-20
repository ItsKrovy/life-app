import unittest
from pathlib import Path

from security_release import authorize_release


COMMIT = "a" * 40
ROOT = Path(__file__).resolve().parents[2]


class ReleasePolicyTests(unittest.TestCase):
    def test_encrypted_native_releases(self):
        workflows = ROOT / ".github/workflows"
        wpf = (workflows / "desktop-v2-release.yml").read_text(encoding="utf-8")
        package = (ROOT / "desktop-v2/installer/package.ps1").read_text(encoding="utf-8")
        self.assertIn("-SecurityV2EncryptedOnly", wpf)
        self.assertIn("-p:SecurityV2EncryptedOnly=true", package)

        android = (workflows / "android-firebase-distribution.yml").read_text(encoding="utf-8")
        # The release plan runs for both channels and is skipped for private acceptance builds.
        self.assertIn("-PsecurityV2EncryptedOnly=${{ needs.plan.result == 'success' }}", android)

        tauri = (workflows / "desktop-release.yml").read_text(encoding="utf-8")
        self.assertIn('LIFE_TAURI_SECURITY_ENCRYPTED_ONLY: "1"', tauri)

    def test_first_release_requires_manual_exact_version_and_commit(self):
        for values in (
            (COMMIT, "", "", False, False),
            (COMMIT, "3.0.1", COMMIT, True, False),
            (COMMIT, "3.0.0", "b" * 40, True, False),
        ):
            with self.subTest(values=values), self.assertRaises(ValueError):
                authorize_release(*values)
        authorize_release(COMMIT, "3.0.0", COMMIT, True, False)

    def test_ordinary_release_is_automatic_after_cutover(self):
        authorize_release(COMMIT, "", "", False, True)

    def test_explicit_cutover_version_still_needs_exact_approval(self):
        with self.assertRaises(ValueError):
            authorize_release(COMMIT, "3.0.0", "", True, True)
