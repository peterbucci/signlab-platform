"""Protect the reviewed source, cohort contract and standalone public projection."""

import json
import unittest
from copy import deepcopy

from tools import export_public_study as study


def synthetic_grid() -> dict:
    def result(cohort: str, plan: str) -> dict:
        support = study.SUPPORT[cohort]
        missing = int(cohort == "full" and plan == "A-body")
        return {
            "count": sum(support),
            "by_sign": support.copy(),
            "correct": 303,
            "misses": missing * 3,
            "seeds": [
                {"seed": seed, "correct": 100 + i, "misses_by_sign": [0, 0, 0, 0, missing]}
                for i, seed in enumerate(study.SEEDS)
            ],
        }

    return {
        "format": "signlab-cross-validation/1",
        "scope": "development-only",
        "labels": study.LABELS.copy(),
        "matched_train": 2475,
        "cells": {
            f"{model}__{plan}": {
                "family": model,
                "plan": plan,
                "matched": result("matched", plan),
                "full": result("full", plan),
                "compute": {
                    "parameters": 30, "size_bytes": 120, "median_ms": 2.3, "p95_ms": 4.8,
                },
            }
            for model in study.MODELS for plan in study.INPUTS
        },
    }


class PublicStudyTests(unittest.TestCase):
    def test_committed_export_is_reproducible(self) -> None:
        self.assertTrue(study.export(study.SOURCE.read_bytes()) == study.OUTPUT.read_bytes())

    def test_only_public_fields_leave_projection(self) -> None:
        grid = synthetic_grid()
        grid["cells"]["mamba-v1__A"]["compute"]["diagnostic"] = "synthetic-marker"
        public = study.project(grid)
        self.assertNotIn("synthetic-marker", json.dumps(public))
        self.assertEqual(len(public["rows"]), 9)
        for row in public["rows"]:
            self.assertEqual(set(row), {
                "model", "input", "parameters", "checkpointBytes", "medianMs", "p95Ms",
                "matched", "full",
            })
            self.assertEqual(row["matched"], {"correct": [100, 101, 102], "missing": 0})
            self.assertEqual(row["full"]["missing"], 3 if row["input"] == "Shoulder path" else 0)

    def test_unreviewed_bytes_block_export_including_ignored_fields(self) -> None:
        for key in ("signer_id", "weights", "path", "predictions", "video", "landmarks", "logs"):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "Unreviewed"):
                study.export(json.dumps({key: "synthetic-marker"}).encode())

    def test_incompatible_or_incomplete_comparisons_fail(self) -> None:
        source = synthetic_grid()
        for case in ("order", "clip", "seeds", "count", "absent", "timing", "scope", "miss"):
            grid = deepcopy(source)
            cell = grid["cells"]["mamba-v1__A-body"]
            if case == "order":
                grid["labels"].reverse()
            elif case == "clip":
                cell["matched"]["count"] += 1
            elif case == "seeds":
                cell["full"]["seeds"][0]["seed"] = 43
            elif case == "count":
                cell["matched"]["seeds"][0]["correct"] = "synthetic-path"
            elif case == "absent":
                grid["cells"].popitem()
            elif case == "timing":
                cell["compute"]["median_ms"] = float("nan")
            elif case == "scope":
                grid["scope"] = "live"
            else:
                cell["full"]["misses"] = 0
            with self.subTest(case=case), self.assertRaises(ValueError):
                study.project(grid)
