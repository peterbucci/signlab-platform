"""Read the frozen SignLab v1 public experiment history. Python 3.10+, no dependencies."""

import argparse
import base64
import csv
import gzip
import hashlib
import json
import sys
import zlib
from collections import Counter
from pathlib import Path


ARCHIVE = Path(__file__).resolve().parents[1] / "legacy" / "runs.js"
MANIFEST_HASH = "d6423532fa99ac0a0f5499d404cf9a1d6b220ff2eedf145c8abe5ad1e4b4b4c6"
PAYLOAD_HASH = "cfb85144313f3578e36bc7aa216d22ab22d3f7a61dfb317ecb8a85538008dadb"
PREFIX = 'window.SIGNLAB_ARCHIVE = "'
SUFFIX = '";'
NOTICE = ("Historical development results only. Clips shared a repeatedly inspected "
          "split without signer or session grouping. The legacy 'mamba' label "
          "refers to a dense network, not a Mamba implementation.")


def checked(data, digest):
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("SHA-256 mismatch. Use the original SignLab public v1 snapshot.")
    return data


def project(root):
    """Read only reviewed public metadata. Never follow artifact locators or load weights."""
    def read(path, digest):
        raw = (root / path).read_bytes().replace(b"\r\n", b"\n")
        return json.loads(checked(raw, digest))

    manifest = read("manifest.json", MANIFEST_HASH)
    parts = {p["path"]: p["sha256"] for p in manifest["components"]}
    records = []
    for path in sorted(parts):
        if path.startswith("runs/"):
            for row in read(path, parts[path])["records"]:
                row["model_availability"] = row.pop("artifacts")["model"]["availability"]
                records.append(row)
    ids = {r["source_run_id"]: r["record_id"] for r in records}
    promoted = read("promoted-artifacts.json", parts["promoted-artifacts.json"])
    data = {
        "version": 1,
        "source_commit": manifest["source"]["head_commit"],
        "source_manifest_sha256": MANIFEST_HASH,
        "data_role": "development-only",
        "promoted_ids": [ids[a["run_id"]] for a in promoted["artifacts"]],
        "records": records,
    }
    raw = json.dumps(data, separators=(",", ":"), sort_keys=True).encode("ascii")
    return checked(raw, PAYLOAD_HASH)


def load(path=ARCHIVE):
    # The offline page shares this file. Parse the literal without executing JavaScript.
    text = path.read_text(encoding="ascii").strip()
    if not text.startswith(PREFIX) or not text.endswith(SUFFIX):
        raise ValueError("Malformed archive wrapper")
    encoded = text[len(PREFIX):-len(SUFFIX)]
    decoded = gzip.decompress(base64.b64decode(encoded, validate=True))
    return json.loads(checked(decoded, PAYLOAD_HASH))


def select(rows, model=None, status=None, search=""):
    needle = search.casefold()
    for row in rows:
        if model and row["model_key"] != model:
            continue
        if status and row["status"] != status:
            continue
        if not needle or needle in json.dumps(row).casefold():
            yield row


def flatten(data, prefix=""):
    for key, value in data.items():
        if isinstance(value, dict):
            yield from flatten(value, prefix + key + ".")
        else:
            yield prefix + key, value


def compare(rows, ids):
    lookup = {r[k]: r for r in rows for k in ("record_id", "source_run_id")}
    missing = [i for i in ids if i not in lookup]
    if missing:
        raise ValueError("Unknown run ID: " + ", ".join(missing))
    results = [dict(flatten(lookup[i])) for i in ids]
    if len({r["record_id"] for r in results}) != len(results):
        raise ValueError("Select distinct runs")
    print("Field", *(r["record_id"] for r in results), sep="\t")
    for key in sorted(set().union(*results)):
        if key != "record_id":
            print(key, *(json.dumps(r[key]) if key in r else "-" for r in results), sep="\t")


def listing(rows, as_csv):
    fields = ["record_id", "model_key", "status", "val_accuracy", "test_accuracy",
              "test_loss", "samples_test", "model_availability", "source_run_id", "data_role"]
    writer = csv.writer(sys.stdout, delimiter="," if as_csv else "\t", lineterminator="\n")
    writer.writerow(fields)
    for row in rows:
        metrics = row["metrics"]
        writer.writerow([row["record_id"], row["model_key"], row["status"],
                         (metrics["quick"] or {}).get("val_accuracy"), metrics["test_accuracy"],
                         metrics["test_loss"], metrics["samples_test"], row["model_availability"],
                         row["source_run_id"], row["validity"]["data_role"]])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, epilog=NOTICE)
    parser.add_argument("--root", type=Path, help="Original SignLab docs/legacy/export/v1 directory")
    sub = parser.add_subparsers(dest="command")
    query = sub.add_parser("list", help="Search all runs and print tabular metrics")
    query.add_argument("--model", choices=("causal_gru", "causal_lstm", "causal_tcn", "mamba"))
    query.add_argument("--status", choices=("succeeded", "failed", "running"))
    query.add_argument("--search", default="", help="Substring in IDs, metadata or settings")
    query.add_argument("--csv", action="store_true", help="Write CSV to standard output")
    detail = sub.add_parser("compare", help="Show all settings and metrics for one or more IDs")
    detail.add_argument("ids", nargs="+", help="record_id or source_run_id")
    sub.add_parser("bundle", help="Rebuild the offline data file on stdout from --root")
    args = parser.parse_args(argv)
    try:
        if args.command == "bundle":
            if not args.root:
                parser.error("bundle requires --root")
            blob = gzip.compress(project(args.root), compresslevel=9, mtime=0)
            print(PREFIX + base64.b64encode(blob).decode("ascii") + SUFFIX)
            return
        data = json.loads(project(args.root)) if args.root else load()
        rows = data["records"]
        print(NOTICE, file=sys.stderr)
        if args.command == "list":
            listing(select(rows, args.model, args.status, args.search), args.csv)
        elif args.command == "compare":
            compare(rows, args.ids)
        else:
            print(f"{len(rows)} historical runs at {data['source_commit'][:7]}")
            for key in ("status", "model_key", "model_availability"):
                print(key, dict(sorted(Counter(r[key] for r in rows).items())))
            print("Legacy desktop selections:", *data["promoted_ids"])
            print("Use list --help for filters, or compare followed by one or more run IDs.")
    except (OSError, ValueError, zlib.error, EOFError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
