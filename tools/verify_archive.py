"""Reconcile the offline catalog against public SignLab export v1. No private inputs."""

import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

if __package__:
    from . import experiments
else:
    import experiments

REFERENCE = Path(__file__).resolve().parents[1] / "tests" / "archive_reference.json"
COUNTS = {"succeeded": 457, "failed": 6, "running": 1}
CORRECT = {"run-000354": 53, "run-000417": 51, "run-000439": 54, "run-000459": 52}


def canonical(data):
    return json.dumps(data, separators=(",", ":"), sort_keys=True).encode("ascii")


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def promoted_reference(root):
    """Verify the manifest and shards, then read the four original, unprojected rows."""
    raw = experiments.project(root)
    rows = {}
    def read(path, expected):
        block = (root / path).read_bytes().replace(bytes([13, 10]), bytes([10]))
        return json.loads(experiments.checked(block, expected))

    manifest = read('manifest.json', experiments.MANIFEST_HASH)
    hashes = {x['path']: x['sha256'] for x in manifest['components']}
    for part in manifest["components"]:
        if part["path"].startswith("runs/"):
            block = (root / part["path"]).read_bytes().replace(b"\r\n", b"\n")
            for row in json.loads(experiments.checked(block, part["sha256"]))["records"]:
                if row["source_run_id"] in rows:
                    raise ValueError("Duplicate upstream source ID")
                rows[row["source_run_id"]] = row
    artifacts = read('promoted-artifacts.json', hashes['promoted-artifacts.json'])["artifacts"]
    result = {}
    for item in artifacts:
        row = rows[item["run_id"]]
        if row["model_key"] != item["model_key"]:
            raise ValueError("Promoted family mismatch")
        result[row["record_id"]] = fingerprint(row)
    if list(result) != list(CORRECT):
        raise ValueError("Promoted identity mismatch")
    return raw, result


def fingerprint(row):
    return {
        "source_run_id": row["source_run_id"],
        "model_key": row["model_key"],
        "configuration": digest(row["configuration"]),
        "metrics": digest(row["metrics"]),
    }


def verify(data, reference):
    rows = data["records"]
    if len(rows) != 464 or Counter(r["status"] for r in rows) != COUNTS:
        raise ValueError("Historical counts changed")
    for key in ("source_run_id", "record_id"):
        if len({r[key] for r in rows}) != len(rows):
            raise ValueError("Duplicate " + key)
    if data["promoted_ids"] != list(CORRECT) or set(reference) != set(CORRECT):
        raise ValueError("Promoted selection changed")
    for row in rows:
        if (row["validity"]["data_role"] != "development-only"
                or row["validity"]["eligible_for_locked_test"] is not False):
            raise ValueError("Invalid historical eligibility")
        key = row["record_id"]
        if key in CORRECT:
            if fingerprint(row) != reference[key]:
                raise ValueError("Promoted settings or metrics changed")
            metrics = row["metrics"]
            if (metrics["samples_test"] != 62
                    or abs(metrics["test_accuracy"] - CORRECT[key] / 62) > 1e-6):
                raise ValueError("Historical accuracy mismatch")
    # This covers every field, including any unreviewed additions or path substitutions.
    return experiments.checked(canonical(data), experiments.PAYLOAD_HASH)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, help="Pinned public export v1 directory")
    args = parser.parse_args()
    reference = json.loads(REFERENCE.read_bytes())
    raw = verify(experiments.load(), reference)
    if args.root:
        upstream, selections = promoted_reference(args.root)
        if upstream != raw or selections != reference:
            raise ValueError("Pinned export does not match offline evidence")
        print("Upstream projection and four original configurations and summaries match")
    print(hashlib.sha256(raw).hexdigest(), "464 unique records", COUNTS)
    for key, correct in CORRECT.items():
        print(key, reference[key]["model_key"], f"{correct}/62", "development only")


if __name__ == "__main__":
    main()
