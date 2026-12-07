import unittest

from security_release import authorize_release


COMMIT = "a" * 40


class ReleasePolicyTests(unittest.TestCase):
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
