"""Read-only source registry and private local dataset provider."""

import hashlib
import json
import os
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import asdict
from pathlib import Path
from tempfile import TemporaryDirectory

from .files import (
    checked,
    disjoint,
    fingerprint,
    private_path,
    source_path,
    storage_errors,
    verify_file,
    write_record,
)
from .records import (
    Artifact,
    Dataset,
    Registration,
    Source,
    StorageError,
    check_id,
    check_token,
    digest,
    encode,
)


class LocalStore:
    @storage_errors()
    def __init__(self, output: Path) -> None:
        self._output = private_path(output)

    def _config(self, name: str) -> Path:
        check_token(name)
        return checked(self._output / f"root-{digest(name)}.json")

    def _validate_root(self, root: Path) -> Path:
        disjoint(root, self._output)
        if not checked(root).is_dir():
            raise StorageError("missing")
        return root

    def _root(self, name: str) -> Path:
        return self._validate_root(Path(json.loads(self._config(name).read_bytes())))

    @storage_errors()
    def approve(self, name: str, root: Path) -> None:
        config = self._config(name)
        approved = self._validate_root(private_path(root))
        checked(self._output).mkdir(mode=0o700, parents=True, exist_ok=True)
        write_record(config, encode(str(approved)))

    @storage_errors()
    def remap(self, name: str, root: Path) -> None:
        config = self._config(name)
        if not config.is_file():
            raise StorageError("unapproved")
        approved = self._validate_root(private_path(root))
        # Re-registration can leave several revisions for one logical location.
        # Check each file against its known revisions. Reads still pin one exact hash.
        expected: dict[str, set[tuple[str, int]]] = {}
        for alias, relative, artifact in self._sources():
            if alias == name:
                expected.setdefault(relative, set()).add((artifact.sha256, artifact.size_bytes))
        for relative, revisions in expected.items():
            if fingerprint(source_path(approved, relative)) not in revisions:
                raise StorageError("changed")
        write_record(config, encode(str(approved)), replace=True)

    def _source(self, artifact_id: str) -> tuple[str, str, Artifact]:
        check_id(artifact_id)
        record = json.loads(checked(self._output / f"source-{artifact_id}.json").read_bytes())
        if digest(record) != artifact_id:
            raise StorageError("changed")
        return (
            record["root"],
            record["relative_path"],
            Artifact(id=artifact_id, **record["artifact"]),
        )

    def _sources(self) -> Iterator[tuple[str, str, Artifact]]:
        for path in checked(self._output).glob("source-*.json"):
            yield self._source(path.stem.removeprefix("source-"))

    @storage_errors()
    def register(
        self,
        name: str,
        sources: Iterable[Source],
        *,
        dry_run: bool = False,
        expected_sha256: Mapping[str, str] | None = None,
    ) -> list[Registration]:
        """Check any supplied pins by relative path before persisting the batch."""
        root = self._root(name)
        known = {artifact.id: artifact.sha256 for _, _, artifact in self._sources()}
        hashes = set(known.values())
        results: list[Registration] = []
        pending: dict[str, bytes] = {}
        for source in sources:
            if source.kind not in ("recording", "landmarks", "model"):
                raise StorageError("invalid_kind")
            sha, size = fingerprint(source_path(root, source.relative_path))
            if expected_sha256 is not None and expected_sha256.get(source.relative_path) != sha:
                raise StorageError("changed")
            metadata = asdict(source)
            relative = metadata.pop("relative_path")
            metadata.update(sha256=sha, size_bytes=size)
            record = {"root": name, "relative_path": relative, "artifact": metadata}
            key = digest(record)
            artifact = Artifact(id=key, **metadata)
            if key in known:
                results.append(Registration(artifact, "existing"))
            else:
                results.append(Registration(artifact, "duplicate" if sha in hashes else "new"))
                pending[key] = encode(record)
                hashes.add(sha)
                known[key] = sha
        if not dry_run:
            for key, data in pending.items():
                write_record(self._output / f"source-{key}.json", data)
        return results

    def _resolve(self, artifact_id: str) -> tuple[Path, Artifact]:
        if not isinstance(artifact_id, str):
            raise StorageError("invalid_id")
        if artifact_id.startswith("processed-"):
            version = artifact_id.removeprefix("processed-")
            dataset = self.manifest(version)
            if dataset is None:
                raise StorageError("missing")
            return self._output / version / "data", dataset.output
        alias, relative, artifact = self._source(artifact_id)
        return source_path(self._root(alias), relative), artifact

    @storage_errors()
    def verify(self, artifact_id: str) -> Artifact:
        path, artifact = self._resolve(artifact_id)
        verify_file(path, artifact)
        return artifact

    @storage_errors()
    def read(self, artifact_id: str) -> bytes:
        path, artifact = self._resolve(artifact_id)
        data = checked(path).read_bytes()
        if len(data) != artifact.size_bytes or hashlib.sha256(data).hexdigest() != artifact.sha256:
            raise StorageError("changed")
        return data

    @storage_errors()
    def manifest(self, version: str) -> Dataset | None:
        check_id(version)
        folder = checked(self._output / version)
        if not folder.exists():
            return None
        record = json.loads(checked(folder / "manifest.json").read_bytes())
        if not isinstance(record, dict):
            raise StorageError("invalid_metadata")
        checksum = record.pop("sha256")
        if (
            digest(record) != checksum
            or record["version"] != version
            or digest(record["inputs"]) != version
            or record["output"]["id"] != f"processed-{version}"
        ):
            raise StorageError("changed")
        return Dataset(version, record["inputs"], Artifact(**record["output"]))

    @storage_errors()
    def commit(self, inputs: dict[str, object], chunks: Iterable[bytes]) -> Dataset:
        version = digest(inputs)
        destination = checked(self._output / version)
        with TemporaryDirectory(dir=checked(self._output), prefix=".stage-") as staging:
            folder = Path(staging)
            checksum = hashlib.sha256()
            size = 0
            with (folder / "data").open("xb") as output:
                for chunk in chunks:
                    output.write(chunk)
                    checksum.update(chunk)
                    size += len(chunk)
                output.flush()
                os.fsync(output.fileno())
            if not size:
                raise StorageError("empty_output")
            artifact = Artifact(
                f"processed-{version}",
                "processed",
                checksum.hexdigest(),
                size,
                origin="preprocessing",
            )
            verify_file(folder / "data", artifact)
            record = asdict(Dataset(version, inputs, artifact))
            write_record(folder / "manifest.json", encode({**record, "sha256": digest(record)}))
            # A successful version is always a nonempty directory. A same-volume
            # rename can never replace it, even between two simultaneous writers.
            try:
                os.rename(folder, destination)
            except OSError:
                if not destination.is_dir():
                    raise
        winner = self.manifest(version)
        if winner is None:
            raise StorageError("missing")
        self.verify(winner.output.id)
        return winner

    @storage_errors()
    def save_link(self, link: dict[str, object]) -> str:
        key = digest(link)
        write_record(self._output / f"link-{key}.json", encode(link))
        return key

    @storage_errors()
    def read_link(self, key: str) -> dict[str, object]:
        check_id(key)
        link = json.loads(checked(self._output / f"link-{key}.json").read_bytes())
        if not isinstance(link, dict) or digest(link) != key:
            raise StorageError("changed")
        return link
