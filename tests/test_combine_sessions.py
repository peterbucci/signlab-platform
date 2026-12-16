"""Synthetic single-take exports only. No camera, private files or network."""

import hashlib
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from tools import check_sessions as check
from tools import combine_sessions


class CombineTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name).resolve()
        self.out = self.folder / "batch.sessions.private.json"
        self.first = self.export(1)
        self.second = self.export(2)

    def export(self, n: int, fps: int = 30, **changes: object) -> Path:
        video = self.folder / f"sample_{n}.y4m"
        media = (
            f"YUV4MPEG2 W640 H480 F{fps}:1 Ip C420\n".encode()
            + (b"FRAME\n" + bytes([n]) * check.FRAME_BYTES) * 3
        )
        video.write_bytes(media)
        now = datetime.now(timezone.utc)
        row = {
            "id": f"session_{n}",
            "source": video.stem,
            "signer": "person_a",
            "split": "development",
            "video": video.name,
            "sha256": hashlib.sha256(media).hexdigest(),
            "sourceStartUs": 20,
            "durationUs": 3_000_000 // fps,
            "orientation": "not_mirrored",
            "timelineReviewed": True,
            "approval": {
                "reference": "approval_a",
                "withdrawn": False,
                "capturedAt": (now - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "expiresAt": (now + timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "rawRetention": True,
                "derivedFeatures": True,
                "modelEvaluation": True,
            },
            "intervals": [
                {
                    "startUs": 20,
                    "endUs": 20 + 3_000_000 // fps,
                    "label": "hello" if n == 1 else "inactive",
                    "reviewed": True,
                    "truncated": False,
                    "scenarios": ["fast" if n == 1 else "idle"],
                }
            ],
            **changes,
        }
        path = self.folder / f"input_{n}.sessions.private.json"
        data = {"format": "signlab-sessions/1", "version": f"take_{n}", "sessions": [row]}
        path.write_text(json.dumps(data), encoding="utf-8")
        return path

    def run_combine(self, *sources: Path, against: Path | None = None) -> tuple[int, dict]:
        args = ["batch_v1", str(self.out), *map(str, sources)]
        if against:
            args = ["--evaluation-against", str(against), *args]
        before = set(self.folder.iterdir())
        with redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:
            status = combine_sessions.main(args)
        self.assertEqual(err.getvalue(), "")
        for value in ("input_", "sample_", "session_", "approval_a", "batch_v1", "person_a"):
            self.assertNotIn(value, out.getvalue())
        self.assertNotIn(str(self.folder), out.getvalue())
        after = before if status == 2 else before | {self.out}
        self.assertEqual(set(self.folder.iterdir()), after)
        return status, json.loads(out.getvalue())

    def test_preserves_order_and_replay_inputs_while_reporting_shortfall(self) -> None:
        sources = [self.second, self.first]
        before = [path.read_bytes() for path in sources]
        status, report = self.run_combine(*sources)
        self.assertEqual(status, 1)
        self.assertIsNone(report["evaluation"])
        self.assertEqual(report, check.audit(self.out))
        result = report["development"]
        self.assertEqual(result["events"], 1)
        self.assertEqual(result["negativeUs"], 100_000)
        self.assertEqual(result["sourceFrameRate"], 30)
        self.assertEqual([path.read_bytes() for path in sources], before)
        saved = json.loads(self.out.read_bytes())
        self.assertEqual(saved["version"], "batch_v1")
        self.assertEqual(saved["sessions"], [json.loads(doc)["sessions"][0] for doc in before])
        original = self.out.read_bytes()
        self.assertEqual(self.run_combine(self.first), (2, {"error": "output_exists"}))
        self.assertEqual(original, self.out.read_bytes())

    def test_historical_rate_must_remain_separate(self) -> None:
        old = self.export(3, fps=20)
        self.assertEqual(self.run_combine(self.first, old), (2, {"error": "mixed_frame_rates"}))
        status, report = self.run_combine(old)
        self.assertEqual(status, 1)
        self.assertEqual(report["development"]["sourceFrameRate"], 20)

    def test_sealed_set_requires_explicit_evaluation_and_distinct_signers(self) -> None:
        sealed = self.export(3, split="evaluation")
        with patch.object(check, "check_video") as read:
            self.assertEqual(self.run_combine(self.first, sealed), (2, {"error": "split"}))
            self.assertEqual(
                self.run_combine(sealed, against=self.first), (2, {"error": "signer_overlap"})
            )
            read.assert_not_called()
        separate = self.export(4, split="evaluation", signer="person_b")
        status, report = self.run_combine(separate, against=self.first)
        self.assertEqual(status, 1)
        self.assertEqual(report["development"]["events"], 1)
        self.assertEqual(report["evaluation"]["events"], 0)
        self.assertEqual(report, check.audit(self.first, self.out))

    def test_rejects_duplicates_unapproved_material_and_drafts_before_reading_media(self) -> None:
        with patch.object(check, "check_video") as read:
            self.assertEqual(
                self.run_combine(self.first, self.first), (2, {"error": "duplicate_id"})
            )
            data = json.loads(self.first.read_bytes())
            duplicate = self.export(3, sha256=data["sessions"][0]["sha256"])
            self.assertEqual(
                self.run_combine(self.first, duplicate), (2, {"error": "duplicate_sha256"})
            )
            data["sessions"][0]["approval"]["withdrawn"] = True
            self.first.write_text(json.dumps(data), encoding="utf-8")
            self.assertEqual(self.run_combine(self.second, self.first), (2, {"error": "scope"}))
            self.first.write_text('{"format":"draft"}', encoding="utf-8")
            self.assertEqual(self.run_combine(self.first), (2, {"error": "schema"}))
            read.assert_not_called()

    def test_rejects_untrusted_locations_and_tampered_media(self) -> None:
        separate = self.folder / "nested"
        separate.mkdir()
        foreign = separate / self.second.name
        foreign.write_bytes(self.second.read_bytes())
        self.assertEqual(self.run_combine(foreign), (2, {"error": "manifest_directory"}))
        with patch.object(check, "ROOT", self.folder):
            self.assertEqual(self.run_combine(self.first), (2, {"error": "manifest_path"}))
        modified = self.export(3, sha256="0" * 64)
        self.assertEqual(self.run_combine(modified), (2, {"error": "media_hash"}))
