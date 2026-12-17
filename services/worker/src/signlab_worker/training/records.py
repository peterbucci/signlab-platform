"""Private, single-attempt output and reproducibility metadata."""

import hashlib
import json
import platform
from importlib.metadata import version
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .graphs import PRESETS

WORKER = Path(__file__).resolve().parents[3]
ROOT = WORKER.parents[1]


class Schedule(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True)

    plan: Literal["v1", "v2"]
    split: str = Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$")
    seed: int = Field(ge=0, lt=2**32)
    threads: int = Field(default=1, ge=1, le=4)
    epochs: int = Field(default=30, ge=1, le=30)


class Settings(Schedule):
    preset: str

    @field_validator("preset")
    @classmethod
    def supported_graph(cls, value: str) -> str:
        if value not in PRESETS:
            raise ValueError("Unsupported model preset")
        return value


def create_directory(path: Path) -> Path:
    """Reserve a fresh leaf outside checkouts and prior runs, including linked worktrees."""
    if path.is_symlink() or path.is_junction():
        raise ValueError("Linked output directory")
    target = path.resolve()
    if target.is_relative_to(ROOT) or any(
        (p / ".git").exists() or (p / "run.json").exists() for p in target.parents
    ):
        raise ValueError("Choose a private output location")
    target.mkdir(mode=0o700, parents=True, exist_ok=False)
    return target


def digest(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def provenance(settings: Schedule) -> dict[str, object]:
    source = WORKER / "src/signlab_worker"
    training = source / "training"
    plan = ROOT / f"packages/contracts/desktop/desktop-pos-vel-30-{settings.plan}.json"
    # Match the storage package's identity for versioned JSON, independent of whitespace.
    canonical = json.dumps(json.loads(plan.read_bytes()), sort_keys=True, separators=(",", ":"))
    files = [source / "desktop_preprocessing.py", *sorted(training.glob("*.py"))]
    hashes = {p.relative_to(source).as_posix(): digest(p) for p in files}
    return {
        "settings": settings.model_dump(mode="json"),
        "environment": {
            "python": platform.python_version(),
            "system": platform.system(),
            "machine": platform.machine(),
            "device": "CPU",
            **{pkg: version(pkg) for pkg in ("tensorflow", "keras", "numpy", "pydantic")},
        },
        "source_sha256": hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest(),
        "lock_sha256": digest(WORKER / "uv.lock"),
        "plan_sha256": hashlib.sha256(canonical.encode()).hexdigest(),
    }


def persist(directory: Path, record: dict[str, object]) -> None:
    """Readers see one complete snapshot. Only a successful snapshot authorizes consumption."""
    payload = json.dumps(record, allow_nan=False, indent=2, sort_keys=True)
    temporary = directory / ".run.tmp"
    temporary.write_text(payload + "\n", encoding="utf-8")
    temporary.replace(directory / "run.json")
