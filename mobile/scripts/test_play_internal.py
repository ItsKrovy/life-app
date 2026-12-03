import hashlib
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

import play_internal


class PublishInternalTests(unittest.TestCase):
    bundle = b"mock AAB"
    app = play_internal.APP
    edit = app + "/edits/42"
    code = 17003
    name = "2.0.63"
    entry = {"versionCode": code, "sha256": hashlib.sha256(bundle).hexdigest()}

    def publish(self, request):
        play_internal.publish(self.bundle, self.code, self.name, request)

    def test_uploads_and_confirms_only_internal_testing(self):
        for track in ("qa", "internal"):
            completed = {"name": self.name, "status": "completed", "versionCodes": ["17003"]}
            tracks = {"tracks": [{"track": "production"}, {"track": track}]}
            request = Mock(side_effect=[
                {"id": "42"}, tracks, {}, {}, self.entry, {}, {},
                {"id": "43"}, {"tracks": [{"track": track, "releases": [completed]}]}, {},
            ])
            with self.subTest(track=track):
                self.publish(request)
                writes = [call.args for call in request.call_args_list if call.args[0] == "PUT"]
                self.assertEqual(writes, [
                    ("PUT", f"{self.edit}/tracks/{track}", {"track": track, "releases": [completed]}),
                ])

    def test_published_bundle_can_be_retried_without_upload_or_commit(self):
        request = Mock(side_effect=[
            {"id": "42"},
            {"tracks": [{"track": "qa", "releases": [{"status": "completed", "versionCodes": ["17003"]}]}]},
            {"bundles": [self.entry]}, {}, {},
        ])
        self.publish(request)
        self.assertEqual([call.args[0] for call in request.call_args_list], ["POST", "GET", "GET", "GET", "DELETE"])

    def test_incomplete_release_reuses_existing_bundle(self):
        release = {"status": "draft", "versionCodes": ["17003"]}
        request = Mock(side_effect=[
            {"id": "42"}, {"tracks": [{"track": "qa", "releases": [release]}]}, {"bundles": [self.entry]}, {}, {}, {},
            {"id": "43"}, {"tracks": [{"track": "qa", "releases": [{**release, "status": "completed"}]}]}, {},
        ])
        self.publish(request)
        self.assertFalse(any("/upload" in call.args[1] for call in request.call_args_list))

    def test_attempt_to_reuse_version_code_for_different_bundle_fails(self):
        request = Mock(side_effect=[
            {"id": "42"}, {"tracks": [{"track": "qa"}]},
            {"bundles": [{**self.entry, "sha256": "0" * 64}]}, {}, {},
        ])
        with self.assertRaisesRegex(ValueError, "different bundle"):
            self.publish(request)

    def test_rejects_older_version_even_if_newer_apk_is_unassigned(self):
        request = Mock(side_effect=[
            {"id": "42"}, {"tracks": [{"track": "qa"}]}, {}, {"apks": [{"versionCode": 17004}]}, {},
        ])
        with self.assertRaisesRegex(ValueError, "newer release"):
            self.publish(request)
        self.assertEqual(request.call_args.args, ("DELETE", self.edit))

    def test_inventory_reports_highest_upload_and_named_release(self):
        request = Mock(side_effect=[
            {"tracks": [{"track": "qa", "releases": [{"name": "17003 (2.0.63)", "versionCodes": ["17003"]}]}]},
            {"bundles": [{"versionCode": 17004}]},
            {"apks": [{"versionCode": 17005}]},
        ])
        self.assertEqual(play_internal.read_inventory(self.edit, request)[2:], (17005, "2.0.63"))

    def test_generated_apk_waits_for_play_and_downloads_the_matching_signer(self):
        direct = "a" * 64
        request = Mock(side_effect=[
            {},
            {"generatedApks": [
                {"certificateSha256Hash": "c" * 64},
                {"certificateSha256Hash": direct.upper(), "generatedUniversalApk": {"downloadId": "apk1"}},
            ]},
            b"play-generated apk",
        ])
        pause = Mock()
        with TemporaryDirectory() as directory:
            apk = Path(directory) / "Life.apk"
            play_internal.generated_apk(self.code, direct, apk, request, pause)
            self.assertEqual(apk.read_bytes(), b"play-generated apk")
        pause.assert_called_once_with(20)
        self.assertEqual(request.call_args.args[-1], f"{self.app}/generatedApks/17003/downloads/apk1:download?alt=media")

    def test_generated_apk_refuses_an_unrelated_signing_key(self):
        request = Mock(return_value={"generatedApks": [{"certificateSha256Hash": "b" * 64}]})
        with self.assertRaisesRegex(ValueError, "Direct signing certificate"):
            play_internal.generated_apk(self.code, "a" * 64, Path("unused.apk"), request)
