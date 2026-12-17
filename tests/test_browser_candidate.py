"""Synthetic checks for the private exporter, without TensorFlow or private assets."""

import json
import unittest
from hashlib import sha256
from pathlib import Path

from tools import export_browser_candidate as candidate


class BrowserCandidateTests(unittest.TestCase):
    def setUp(self) -> None:
        self.weights = b"synthetic checkpoint"
        digest = sha256(self.weights).hexdigest()
        self.run = {
            "format": "signlab-desktop-run/1",
            "status": "succeeded",
            "label_order": candidate.LABELS,
            "settings": {"preset": "dense-459", "seed": 42, "plan": "v2"},
            "plan_sha256": candidate.PLAN_SHA256,
            "checkpoint": {"file": "best.keras", "size_bytes": len(self.weights), "sha256": digest},
        }
        self.family = {
            "decision": "consider-local-browser-test",
            "candidate_seed": 42,
            "failed_pairs": 0,
        }
        self.report = {
            "format": "signlab-centering-replay-results/1",
            "mode": "development",
            "status": "succeeded",
            "label_order": candidate.LABELS,
            "families": {"dense-459": self.family},
            "checkpoints": {"dense-459-42-v2": digest},
        }

    def test_requires_an_eligible_development_checkpoint(self) -> None:
        candidate._require_nominee(self.report, self.run, self.weights)
        for change in [
            {"candidate_seed": 43},
            {"decision": "hold"},
            {"failed_pairs": 1},
        ]:
            report = self.report | {"families": {"dense-459": self.family | change}}
            with self.subTest(change=change), self.assertRaises(ValueError):
                candidate._require_nominee(report, self.run, self.weights)
        for change in [{"mode": "synthetic"}, {"status": "failed"}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                candidate._require_nominee(self.report | change, self.run, self.weights)
        with self.assertRaises(ValueError):
            candidate._require_nominee(self.report, self.run, b"corrupt checkpoint!")

    def test_rejects_same_shape_plan_or_vocabulary_swap(self) -> None:
        for change in [
            {"settings": self.run["settings"] | {"plan": "v1"}},
            {"plan_sha256": "0" * 64},
            {"label_order": candidate.LABELS[::-1]},
        ]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                candidate._require_nominee(self.report, self.run | change, self.weights)

    def test_export_contract_matches_the_browser_and_actual_plan(self) -> None:
        root = Path(__file__).resolve().parents[1]
        contract = json.loads((root / "apps/demo/resources/experimental-v1.json").read_bytes())
        plan = json.loads(
            (root / "packages/contracts/desktop/desktop-pos-vel-30-v2.json").read_bytes()
        )
        encoded = json.dumps(plan, sort_keys=True, separators=(",", ":")).encode()
        self.assertEqual(sha256(encoded).hexdigest(), contract["planSha256"])
        model = b"synthetic bytes"
        source = {"runSha256": "a" * 64}
        self.assertEqual(
            json.loads(candidate._manifest(model, source)),
            contract | {"bytes": len(model), "sha256": sha256(model).hexdigest(), "source": source},
        )

    def test_all_scores_and_first_maximum_must_agree(self) -> None:
        expected = [0.5, 0.5, 0.0, 0.0, 0.0]
        self.assertEqual(candidate._compare(expected, expected), 0)
        for actual in [
            [0.49999, 0.50001, 0.0, 0.0, 0.0],
            [0.5, 0.49, 0.01, 0.0, 0.0],
            [0.5, float("nan"), 0.0, 0.0, 0.0],
            expected[:-1],
        ]:
            with self.subTest(actual=actual), self.assertRaises(ValueError):
                candidate._compare(expected, actual)
