"""Invented pixels and review flags for offline preflight checks. No participant data."""

import hashlib
import io
import json
import tempfile
import unittest
from collections import Counter
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from tools import check_sessions as check


def document(row: dict) -> dict:
    return {"format": "signlab-sessions/1", "version": "private_7", "sessions": [row]}


def interval(label: str, start: int, end: int, tag: str) -> dict:
    return {
        "startUs": start,
        "endUs": end,
        "label": label,
        "reviewed": True,
        "truncated": False,
        "scenarios": [tag],
    }


def utc(days: int) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")


class SessionTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "development.sessions.private.json"
        self.video = self.root / "source_a.y4m"
        self.data = (
            b"YUV4MPEG2 W640 H480 F20:1 Ip A1:1 C420jpeg\n"
            + (b"FRAME\n" + bytes(check.FRAME_BYTES)) * 6
        )
        self.video.write_bytes(self.data)
        self.row = {
            "id": "session_a",
            "source": "source_a",
            "signer": "signer_a",
            "split": "development",
            "video": self.video.name,
            "sha256": hashlib.sha256(self.data).hexdigest(),
            "sourceStartUs": 1_000_000,
            "durationUs": 300_000,
            "orientation": "not_mirrored",
            "timelineReviewed": True,
            "approval": {
                "reference": "grant_a",
                "withdrawn": False,
                "capturedAt": utc(-1),
                "expiresAt": utc(5),
                "rawRetention": True,
                "derivedFeatures": True,
                "modelEvaluation": True,
            },
            "intervals": [
                interval("inactive", 1_000_000, 1_050_000, "idle"),
                interval("hello", 1_050_000, 1_150_000, "fast"),
                interval("other", 1_250_000, 1_300_000, "unrelated"),
            ],
        }

    def run_check(self, *args: str) -> tuple[int, dict]:
        self.path.write_text(json.dumps(document(self.row)), encoding="utf-8")
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            code = check.main([str(self.path), *args])
        self.assertEqual(stderr.getvalue(), "")
        for secret in (
            str(self.root),
            "source_a",
            "signer_a",
            "session_a",
            "grant_a",
            self.row["sha256"],
            "private_7",
            "y4m",
        ):
            self.assertNotIn(secret, stdout.getvalue())
        return code, json.loads(stdout.getvalue())

    def test_counts_only_reviewed_time_and_keeps_sealed_data_unopened(self) -> None:
        (self.root / "evaluation.sessions.private.json").write_bytes(b"invalid")
        code, report = self.run_check()
        self.assertEqual(code, 1)
        self.assertIsNone(report["evaluation"])
        result = report["development"]
        self.assertEqual(result["sourceFrameRate"], 20)
        self.assertEqual(result["byPrompt"]["hello"], 1)
        self.assertEqual(result["byScenario"]["unrelated"], 1)
        self.assertEqual(result["missingEvents"], 99)
        self.assertEqual(result["negativeUs"], 100_000)  # Unannotated gap excluded.
        self.assertEqual(result["missingNegativeUs"], 1_799_900_000)
        self.assertFalse(result["coverageMet"])

    def test_native_30_fps_rounds_once_at_the_end_of_the_file(self) -> None:
        data = self.data.replace(b"F20:1", b"F30:1")
        for frames, duration_us in ((10, 333_333), (11, 366_667), (12, 400_000)):
            with self.subTest(frames=frames):
                media = data + (b"FRAME\n" + bytes(check.FRAME_BYTES)) * (frames - 6)
                self.video.write_bytes(media)
                self.row.update(sha256=hashlib.sha256(media).hexdigest(), durationUs=duration_us)
                code, report = self.run_check()
                self.assertEqual(code, 1)
                self.assertEqual(report["development"]["sourceFrameRate"], 30)
                self.assertEqual(report["development"]["negativeUs"], 100_000)
                self.row["durationUs"] = frames * 33_333
                self.assertEqual(self.run_check(), (2, {"error": "duration"}))

    def test_legacy_and_desktop_session_coverage_cannot_be_pooled(self) -> None:
        media = self.data.replace(b"F20:1", b"F30:1") + (b"FRAME\n" + bytes(check.FRAME_BYTES)) * 3
        (self.root / "source_b.y4m").write_bytes(media)
        manifest = document(self.row)
        manifest["sessions"].append(
            dict(
                self.row,
                id="session_b",
                source="source_b",
                video="source_b.y4m",
                sha256=hashlib.sha256(media).hexdigest(),
            )
        )
        self.path.write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaisesRegex(check.InvalidSession, "mixed_frame_rates"):
            check.audit(self.path)

    def test_exact_coverage_floor_requires_every_prompt_and_scenario(self) -> None:
        stats = check.Coverage(
            1, Counter(dict.fromkeys(check.PROMPTS, 20)), Counter(check.SCENARIOS), 1_800_000_000
        )
        self.assertTrue(stats.report()["coverageMet"])
        stats.negative_us -= 1
        self.assertFalse(stats.report()["coverageMet"])
        stats.negative_us += 1
        stats.prompts["no"] = 0
        stats.prompts["yes"] += 20
        self.assertFalse(stats.report()["coverageMet"])
        stats.prompts["no"] = 1
        stats.scenarios["close"] = 0
        self.assertFalse(stats.report()["coverageMet"])

    def test_missing_or_expired_review_prevents_all_video_access(self) -> None:
        for key, value in (
            ("withdrawn", True),
            ("modelEvaluation", 1),
            ("derivedFeatures", False),
            ("rawRetention", False),
            ("capturedAt", utc(1)),
            ("expiresAt", utc(-1)),
            ("expiresAt", utc(731)),
            ("expiresAt", "invalid"),
        ):
            with (
                self.subTest(key=key),
                patch.dict(self.row["approval"], {key: value}),
                patch.object(check, "check_video") as reader,
            ):
                self.assertEqual(self.run_check()[0], 2)
                reader.assert_not_called()

    def test_invalid_timestamp_scope_label_or_scenario(self) -> None:
        target = self.row["intervals"][1]
        for key, value in (
            ("startUs", True),
            ("startUs", 1_049_999),
            ("endUs", 1_050_000),
            ("endUs", 1_300_001),
            ("label", "abstain"),
            ("reviewed", False),
            ("truncated", True),
            ("scenarios", ["idle"]),
            ("scenarios", ["fast", "fast"]),
            ("scenarios", ["fast", "slow"]),
        ):
            with self.subTest(key=key), patch.dict(target, {key: value}):
                self.assertEqual(self.run_check()[0], 2)

    def test_media_policy_and_actual_duration(self) -> None:
        for key, value in (
            ("video", "../source_a.y4m"),
            ("orientation", "mirrored"),
            ("timelineReviewed", False),
            ("durationUs", 400_000),
            ("durationUs", 300_001),
            ("sha256", "f" * 64),
            ("split", "evaluation"),
        ):
            with self.subTest(key=key), patch.dict(self.row, {key: value}):
                self.assertEqual(self.run_check()[0], 2)
        self.video.unlink()
        self.assertEqual(self.run_check(), (2, {"error": "media_path"}))

    def test_incompatible_y4m_fails_even_when_hash_matches(self) -> None:
        for bad in (
            self.data[:-1],
            self.data.replace(b"W640", b"W320"),
            self.data.replace(b"F20:1", b"F30:1"),
            self.data.replace(b"F20:1", b"F25:1"),
            self.data.replace(b"F20:1", b"F30:1 F20:1"),
            self.data.replace(b"FRAME", b"FRAMX"),
        ):
            self.video.write_bytes(bad)
            self.row["sha256"] = hashlib.sha256(bad).hexdigest()
            self.assertEqual(self.run_check()[0], 2)

    def test_check_both_splits_before_opening_video_and_never_pool_counts(self) -> None:
        evaluation = self.root / "evaluation.sessions.private.json"
        media = self.data[:-1] + b"\x01"
        (self.root / "source_b.y4m").write_bytes(media)
        other = dict(
            deepcopy(self.row),
            split="evaluation",
            signer="signer_b",
            id="session_b",
            source="source_b",
            video="source_b.y4m",
            sha256=hashlib.sha256(media).hexdigest(),
        )
        args = ["--evaluation", str(evaluation)]
        for key in ("signer", "id", "source", "sha256"):
            with self.subTest(key=key), patch.object(check, "check_video") as reader:
                duplicate = dict(other, **{key: self.row[key]})
                evaluation.write_text(json.dumps(document(duplicate)), encoding="utf-8")
                self.assertEqual(self.run_check(*args)[0], 2)
                reader.assert_not_called()
        evaluation.write_text(json.dumps(document(other)), encoding="utf-8")
        code, report = self.run_check(*args)
        self.assertEqual(code, 1)
        self.assertEqual(report["evaluation"], report["development"])
        self.assertEqual(report["development"]["events"], 1)

    def test_invalid_json_and_bad_arguments_do_not_echo_private_data(self) -> None:
        self.path.write_bytes(b'{"secret-id":0,"secret-id":1}')
        for args in ([str(self.path)], [str(self.path), "secret-id"], ["missing-secret-id"]):
            with redirect_stdout(io.StringIO()) as output:
                self.assertEqual(check.main(args), 2)
            self.assertNotIn("secret-id", output.getvalue())
