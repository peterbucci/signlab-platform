"""Regression tests for the frozen, public-only experiment snapshot."""

import csv
import io
import json
import tempfile
import unittest
from collections import Counter
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from tools import experiments as exp


class ArchiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive = exp.load()
        cls.rows = cls.archive["records"]

    def test_identity_and_status(self):
        self.assertEqual(len(self.rows), 464)
        for key in ("record_id", "source_run_id"):
            self.assertEqual(len({row[key] for row in self.rows}), 464)
        self.assertEqual(Counter(row["status"] for row in self.rows),
                         {"succeeded": 457, "failed": 6, "running": 1})
        self.assertEqual(self.archive["promoted_ids"],
                         ["run-000354", "run-000417", "run-000439", "run-000459"])

    def test_historical_evidence_is_separate_from_artifacts(self):
        for row in self.rows:
            self.assertEqual(row["validity"]["data_role"], "development-only")
            self.assertIs(row["validity"]["eligible_for_locked_test"], False)
            self.assertNotIn("artifacts", row)
        self.assertNotRegex(json.dumps(self.archive), r"(?i)(?:[a-z]:[\\/](?!/)|file://|quarantine://|/Users/|@|\.keras|\.mp4)")

    def test_select_by_model_status_and_case_insensitive_text(self):
        rows = list(exp.select(self.rows, "causal_tcn", "succeeded", "PHASE_C"))
        self.assertIn("run-000439", [row["record_id"] for row in rows])
        self.assertTrue(all(row["model_key"] == "causal_tcn" for row in rows))
        self.assertEqual(list(exp.select(self.rows, search="nonexistent-run-name")), [])

    def test_compare_by_both_stable_ids_and_keep_metrics(self):
        with redirect_stdout(io.StringIO()) as output:
            exp.compare(self.rows, ["20251222_162425_tcn_phase_c_run_003", "run-000417"])
        fields = dict((key, values) for key, *values in
                      csv.reader(io.StringIO(output.getvalue()), delimiter="\t"))
        self.assertEqual(fields["Field"], ["run-000439", "run-000417"])
        self.assertEqual(fields["configuration.sequence_length"], ["30", "30"])
        self.assertAlmostEqual(float(fields["metrics.test_accuracy"][0]), 54 / 62, places=6)
        with self.assertRaisesRegex(ValueError, "distinct"):
            exp.compare(self.rows, ["20251222_162425_tcn_phase_c_run_003", "run-000439"])
        with self.assertRaisesRegex(ValueError, "Unknown"):
            exp.compare(self.rows, ["run_003"])

    def test_csv_exports_only_metric_columns_and_preserves_missing_values(self):
        with redirect_stdout(io.StringIO()) as output, redirect_stderr(io.StringIO()):
            exp.main(["list", "--status", "failed", "--csv"])
        rows = list(csv.DictReader(io.StringIO(output.getvalue())))
        self.assertEqual(len(rows), 6)
        self.assertEqual(rows[0]["test_accuracy"], "")
        self.assertNotIn("configuration", rows[0])
        self.assertEqual(rows[0]["data_role"], "development-only")

    def test_corruption_and_unreviewed_inputs_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "runs.js"
            path.write_text("alert(0)", encoding="ascii")
            with self.assertRaisesRegex(ValueError, "wrapper"):
                exp.load(path)
            path.write_text(exp.PREFIX + "H4sIAAAAAAACA6uuBQBDv6ajAgAAAA==" + exp.SUFFIX,
                            encoding="ascii")
            with self.assertRaisesRegex(ValueError, "mismatch"):
                exp.load(path)
            (Path(tmp) / "manifest.json").write_text("{}", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "mismatch"):
                exp.project(Path(tmp))


if __name__ == "__main__":
    unittest.main()
