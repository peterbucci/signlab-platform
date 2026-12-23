"""Verify report bytes and immutable checkpoints after interruptions, duplication and restart."""

import hashlib
import json
import os
import sys
from pathlib import Path

from signlab_contracts.evaluation import Report

root = Path(os.environ["SIGNLAB_RESULTS"])
rows = json.load(sys.stdin)
assert len(rows) == 2
for row in rows:
    raw = (root / row["pin"]).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == row["pin"]
    doc = Report.model_validate_json(raw)
    assert doc.model_dump() == row["body"]
    for key in (doc.request.bundle, doc.request.checkpoint):
        assert hashlib.sha256((root / key).read_bytes()).hexdigest() == key
print(
    "Reverified both independent reports, training bundles and unchanged checkpoint files."
)
