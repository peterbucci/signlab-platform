"""Offline CI checks for the pinned public projection, without a sibling checkout."""

import copy
import json
import unittest

from tools import experiments
from tools import verify_archive as audit


class ArchiveReferenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = experiments.load()
        cls.reference = json.loads(audit.REFERENCE.read_bytes())

    def test_offline_regeneration_and_promoted_fingerprints(self):
        raw = audit.verify(self.data, self.reference)
        self.assertEqual(json.loads(raw), self.data)

    def test_unreviewed_data_fails_closed(self):
        for field, value, message in [
            ("extra", "unknown", "SHA-256"),
            ("source_run_id", "/home/example/private", "SHA-256"),
            ("source_run_id", self.data["records"][1]["source_run_id"], "Duplicate"),
        ]:
            with self.subTest(field=field, message=message):
                changed = copy.deepcopy(self.data)
                changed["records"][0][field] = value
                with self.assertRaisesRegex(ValueError, message):
                    audit.verify(changed, self.reference)
        changed = copy.deepcopy(self.data)
        changed["records"][0]["validity"]["eligible_for_locked_test"] = True
        with self.assertRaisesRegex(ValueError, "eligibility"):
            audit.verify(changed, self.reference)

    def test_every_promoted_configuration_and_summary_is_pinned(self):
        for key in audit.CORRECT:
            for section in ("configuration", "metrics"):
                with self.subTest(record=key, section=section):
                    reference = copy.deepcopy(self.reference)
                    reference[key][section] = "0" * 64
                    with self.assertRaisesRegex(ValueError, "settings or metrics"):
                        audit.verify(self.data, reference)
