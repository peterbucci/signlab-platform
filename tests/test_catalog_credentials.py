"""No Docker calls or real credentials. Use the launcher's off-checkout state boundary."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from tools import studio


class CredentialTests(unittest.TestCase):
    @patch("tools.studio.subprocess.check_output", return_value=b"")
    def test_reuses_file_and_separates_tokens(self, volumes):
        with tempfile.TemporaryDirectory() as scratch:
            path = Path(scratch) / "test.json"
            created = studio.credentials(path, "scratch")
            self.assertEqual(created, studio.credentials(path, "scratch"))
            self.assertEqual(len(set(created.values())), 3)
            job_keys = studio.job_secrets(created["SIGNLAB_DB_PASSWORD"])
            self.assertEqual(len(set(created.values()) | set(job_keys.values())), 5)
            self.assertEqual(
                job_keys,
                studio.job_secrets(studio.credentials(path, "scratch")["SIGNLAB_DB_PASSWORD"]),
            )
            self.assertEqual(volumes.call_count, 1)
            if os.name != "nt":
                self.assertEqual(path.stat().st_mode & 0o077, 0)
            path.write_bytes(b"{}")
            with self.assertRaises(SystemExit):
                studio.credentials(path, "scratch")
            self.assertEqual(path.read_bytes(), b"{}")

    @patch("tools.studio.subprocess.check_output", return_value=b"scratch_catalog-data\n")
    def test_never_resets_credentials_for_existing_data(self, _volumes):
        with tempfile.TemporaryDirectory() as scratch:
            path = Path(scratch) / "missing.json"
            with self.assertRaisesRegex(SystemExit, "matching credentials"):
                studio.credentials(path, "scratch")
            self.assertFalse(path.exists())

    def test_rejects_checkout(self):
        with self.assertRaisesRegex(SystemExit, "outside the checkout"):
            studio.credentials(studio.ROOT / "test-credentials.json", "scratch")
