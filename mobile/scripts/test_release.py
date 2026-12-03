"""Exercise Android publication without making network requests."""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import release


class PublishTests(unittest.TestCase):
    run_info = dict(runId="16", runNumber=6, commit="b" * 40)
    current = dict(schema=1, versionName="2.0.5", versionCode=5, size=42, sha256="a" * 64,
                   runId="15", runNumber=5, commit="c" * 40)

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.apk = self.directory / "release.apk"
        self.apk.write_bytes(b"mock APK")
        self.apk_key = release.apk_key(dict(versionName="2.0.6", versionCode=6,
                                            sha256=hashlib.sha256(b"mock APK").hexdigest()))

    def publish(self, etag):
        (self.directory / "plan.json").write_text(json.dumps(
            dict(name="2.0.6", code=6, action="publish", etag=etag)))
        release.publish(self.directory, self.run_info, self.apk)

    def test_publishes_verified_apk_then_conditionally_commits_previous(self):
        calls = []

        def preflight(command, *, check, text, input):
            self.assertEqual(command[-1], "preflight")
            self.assertTrue(check and text)
            calls.append(json.loads(input))

        with (patch.object(release, "current_release", return_value=(self.current, '"old"', b"")),
              patch.object(release.subprocess, "run", side_effect=preflight),
              patch.object(release, "r2", side_effect=lambda *args: calls.append(args)),
              patch.object(release, "verify_public", side_effect=lambda *args: calls.append(args))):
            self.publish('"old"')

        manifest = (self.directory / "latest.json").read_bytes()
        published = release.validate_manifest(manifest)
        self.assertEqual(release.apk_key(published["previous"]), release.apk_key(self.current))
        self.assertEqual(calls[0], [
            dict(key=release.MANIFEST, size=len(manifest)), dict(key=self.apk_key, size=self.apk.stat().st_size)])
        self.assertEqual(calls[1][:2], ("put-object", self.apk_key))
        self.assertEqual(calls[2][0], self.apk_key)
        self.assertEqual(calls[3][:2], ("put-object", release.MANIFEST))
        self.assertEqual(calls[3][4:6], ("--if-match", '"old"'))
        self.assertEqual(calls[4][0], release.MANIFEST)

    def test_storage_block_happens_before_upload_or_notification(self):
        blocked = subprocess.CalledProcessError(1, ["node", "preflight"])
        with (patch.object(release, "current_release", return_value=(self.current, '"old"', b"")),
              patch.object(release.subprocess, "run", side_effect=blocked),
              patch.object(release, "r2") as r2,
              patch.object(release, "verify_public") as verify):
            with self.assertRaises(subprocess.CalledProcessError):
                self.publish('"old"')
        r2.assert_not_called()
        verify.assert_not_called()

    def test_first_publication_and_retry_of_an_ambiguous_commit(self):
        def current_release(directory):
            local = directory / "latest.json"
            return (None, None, None) if not local.exists() else (None, '"new"', local.read_bytes())

        def r2(operation, key, *args):
            self.assertEqual(operation, "put-object")
            self.assertIn("--if-none-match", args)
            stderr = "(PreconditionFailed)" if key == self.apk_key else "Lost manifest response"
            raise subprocess.CalledProcessError(1, ["aws"], stderr=stderr)

        with (patch.object(release, "current_release", side_effect=current_release),
              patch.object(release.subprocess, "run"),
              patch.object(release, "r2", side_effect=r2),
              patch.object(release, "verify_public") as verify):
            self.publish(None)
        self.assertIsNone(release.validate_manifest((self.directory / "latest.json").read_bytes())["previous"])
        self.assertEqual(verify.call_count, 2)

    def test_failed_apk_verification_cannot_promote_manifest(self):
        with (patch.object(release, "current_release", return_value=(self.current, '"old"', b"")),
              patch.object(release.subprocess, "run"),
              patch.object(release, "r2") as r2,
              patch.object(release, "verify_public", side_effect=OSError("unavailable"))):
            with self.assertRaises(OSError):
                self.publish('"old"')
        self.assertEqual(r2.call_count, 1)
        self.assertEqual(r2.call_args.args[:2], ("put-object", self.apk_key))


if __name__ == "__main__":
    unittest.main()
