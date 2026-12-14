"""Check restricted replay inputs offline. Python 3.10+, no dependencies."""

import hashlib
import json
import re
import sys
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
PROMPTS = ("hello", "no", "please", "thank_you", "yes")
SCENARIOS = ("fast", "slow", "close", "lost_hands", "pause", "idle", "unrelated")
FRAME_RATES = {b"F20:1": 20, b"F30:1": 30}
FRAME_BYTES = 640 * 480 * 3 // 2
MAX_SAFE_US = 2**53 - 1


class InvalidSession(ValueError):
    """Fixed diagnostic codes only. Never echo untrusted content or paths."""


def require(ok: bool, code: str) -> None:
    if not ok:
        raise InvalidSession(code)


def unique_fields(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    require(len(dict(pairs)) == len(pairs), "duplicate_key")
    return dict(pairs)


def fields(record: Any, expected: str) -> None:
    require(isinstance(record, dict) and record.keys() == set(expected.split()), "schema")


def token(value: Any) -> str:
    require(isinstance(value, str) and bool(re.fullmatch(r"[a-z0-9_-]{1,96}", value)), "id")
    return value


def timestamp(value: Any) -> int:
    require(type(value) is int and 0 <= value <= MAX_SAFE_US, "timestamp")
    return value


def utc(value: Any) -> datetime:
    require(isinstance(value, str), "date")
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        raise InvalidSession("date") from None


def check_review(review: Any, now: datetime) -> None:
    # These are recorded review assertions. This tool cannot authenticate a grant.
    fields(
        review,
        "reference capturedAt expiresAt withdrawn rawRetention derivedFeatures modelEvaluation",
    )
    token(review["reference"])
    require(
        review["withdrawn"] is False
        and all(review[k] is True for k in ("rawRetention", "derivedFeatures", "modelEvaluation")),
        "scope",
    )
    start, end = utc(review["capturedAt"]), utc(review["expiresAt"])
    require(start <= now < end and end - start <= timedelta(days=730), "retention")


def check_video(path: Path, duration_us: int, digest: str) -> int:
    """Check a fixed-rate planar 8-bit 4:2:0 Y4M without decoding or exporting pixels."""
    require(
        not path.is_symlink() and path.is_file() and path.resolve(strict=True) == path, "media_path"
    )
    with path.open("rb") as stream:
        header = stream.readline(1024)
        require(header.startswith(b"YUV4MPEG2 ") and header.endswith(b"\n"), "header")
        tags = [tag for tag in header.split()[1:] if tag[:1] in (b"W", b"H", b"I", b"F", b"C")]
        require(
            len(tags) == 5
            and {b"W640", b"H480", b"Ip"}.issubset(tags)
            and any(t in FRAME_RATES for t in tags)
            and any(t in (b"C420", b"C420jpeg", b"C420mpeg2") for t in tags),
            "format",
        )
        rate = next(FRAME_RATES[tag] for tag in tags if tag in FRAME_RATES)
        frames, remainder = divmod(path.stat().st_size - len(header), 6 + FRAME_BYTES)
        # Round the entire source duration once. At 30 Hz the individual periods
        # alternate between 33,333 and 33,334 microseconds on the integer clock.
        expected_us = (frames * 1_000_000 + rate // 2) // rate
        require(remainder == 0 and frames > 0 and expected_us == duration_us, "duration")
        actual = hashlib.sha256(header)
        for _ in range(frames):
            require(stream.read(6) == b"FRAME\n", "frame_header")
            data = stream.read(FRAME_BYTES)
            require(len(data) == FRAME_BYTES, "truncated_media")
            actual.update(b"FRAME\n")
            actual.update(data)
        require(stream.read(1) == b"" and actual.hexdigest() == digest, "media_hash")
        return rate


@dataclass
class Coverage:
    sessions: int = 0
    prompts: Counter[str] = field(default_factory=Counter)
    scenarios: Counter[str] = field(default_factory=Counter)
    negative_us: int = 0

    def add_intervals(self, rows: Any, start: int, duration: int) -> None:
        require(isinstance(rows, list) and bool(rows), "intervals")
        previous_end = start
        for row in rows:
            fields(row, "label startUs endUs reviewed truncated scenarios")
            require(row["reviewed"] is True and row["truncated"] is False, "review")
            left, right = timestamp(row["startUs"]), timestamp(row["endUs"])
            require(previous_end <= left < right <= start + duration, "interval_bounds")
            previous_end = right
            label, tags = row["label"], row["scenarios"]
            require(label in (*PROMPTS, "other", "inactive"), "label")
            require(
                isinstance(tags, list)
                and all(t in SCENARIOS for t in tags)
                and len(set(tags)) == len(tags),
                "scenario",
            )
            require(not ("fast" in tags and "slow" in tags), "scenario")
            for tag in tags:
                if tag in ("fast", "slow", "close"):
                    require(label in PROMPTS, "scenario")
                if tag in ("idle", "pause"):
                    require(label == "inactive", "scenario")
                if tag == "unrelated":
                    require(label == "other", "scenario")
            self.scenarios.update(tags)
            if label in PROMPTS:
                self.prompts[label] += 1
            else:
                self.negative_us += right - left
        self.sessions += 1

    def report(self) -> dict[str, Any]:
        return {
            "sessions": self.sessions,
            "events": self.prompts.total(),
            "byPrompt": {key: self.prompts[key] for key in PROMPTS},
            "byScenario": {key: self.scenarios[key] for key in SCENARIOS},
            "negativeUs": self.negative_us,
            "missingEvents": max(0, 100 - self.prompts.total()),
            "missingNegativeUs": max(0, 1_800_000_000 - self.negative_us),
            "coverageMet": (
                self.prompts.total() >= 100
                and self.negative_us >= 1_800_000_000
                and all(self.prompts[p] for p in PROMPTS)
                and all(self.scenarios[s] for s in SCENARIOS)
            ),
        }


def audit(development: Path, evaluation: Path | None = None) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    seen: dict[str, set[str]] = {k: set() for k in ("id", "source", "sha256")}
    signers: dict[str, str] = {}
    pending: list[tuple[str, Path, int, str]] = []
    result: dict[str, Any] = {"format": "signlab-session-audit/1", "evaluation": None}
    for split, path in (("development", development), ("evaluation", evaluation)):
        if path is None:
            continue
        require(not path.anchor.startswith("\\\\"), "manifest_path")
        path = path.resolve(strict=True)
        require(not path.is_relative_to(ROOT) and path.is_file(), "manifest_path")
        manifest = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_fields)
        fields(manifest, "format version sessions")
        token(manifest["version"])
        require(manifest["format"] == "signlab-sessions/1", "version")
        require(isinstance(manifest["sessions"], list), "sessions")
        coverage = Coverage()
        for session in manifest["sessions"]:
            fields(
                session,
                "id source signer split video sha256 sourceStartUs durationUs "
                "orientation timelineReviewed approval intervals",
            )
            check_review(session["approval"], now)
            require(session["split"] == split, "split")
            signer = token(session["signer"])
            require(signers.setdefault(signer, split) == split, "signer_overlap")
            for key, values in seen.items():
                value = token(session[key])
                require(value not in values, "duplicate_" + key)
                values.add(value)
            digest = session["sha256"]
            require(bool(re.fullmatch(r"[0-9a-f]{64}", digest)), "digest")
            require(session["video"] == session["source"] + ".y4m", "media_path")
            require(session["orientation"] == "not_mirrored", "orientation")
            require(session["timelineReviewed"] is True, "timeline")
            start = timestamp(session["sourceStartUs"])
            duration = timestamp(session["durationUs"])
            require(duration > 0 and start + duration <= MAX_SAFE_US, "duration")
            coverage.add_intervals(session["intervals"], start, duration)
            pending.append((split, path.parent / session["video"], duration, digest))
        result[split] = {**coverage.report(), "sourceFrameRate": None}

    # Reject scope failures and leakage across the whole set before opening any video.
    for split, video, duration_us, digest in pending:
        rate = check_video(video, duration_us, digest)
        # Never pool historical and native sessions to satisfy coverage.
        require(result[split]["sourceFrameRate"] in (None, rate), "mixed_frame_rates")
        result[split]["sourceFrameRate"] = rate
    return result


def main(args: list[str]) -> int:
    try:
        require(len(args) == 1 or (len(args) == 3 and args[1] == "--evaluation"), "arguments")
        report = audit(Path(args[0]), Path(args[2]) if len(args) == 3 else None)
    except InvalidSession as error:
        print(json.dumps({"error": str(error)}))
        return 2
    except (OSError, ValueError, RuntimeError):
        print(json.dumps({"error": "unreadable_input"}))
        return 2
    print(json.dumps(report, sort_keys=True))
    for split in ("development", "evaluation"):
        if report[split] is not None and not report[split]["coverageMet"]:
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
