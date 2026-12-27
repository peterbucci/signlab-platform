"""Validate all registered private checkpoint files after cancellation and failure."""

import hashlib
import json
import os
import sys
from importlib.util import find_spec
from pathlib import Path

import keras
import numpy as np

from signlab_contracts.training import Trained

assert not find_spec("mediapipe") and not find_spec("av")
assert not os.environ.get("PGPASSWORD")
root = Path(os.environ["SIGNLAB_RESULTS"])
docs = json.load(sys.stdin)
assert len(docs) == 6
for item in docs:
    doc = Trained.model_validate(item)
    file = root / doc.checkpoint
    assert hashlib.sha256(file.read_bytes()).hexdigest() == doc.checkpoint
    # Use the known Keras extension in an isolated temporary directory.
    from tempfile import TemporaryDirectory

    with TemporaryDirectory() as d:
        candidate = Path(d) / "best.keras"
        candidate.write_bytes(file.read_bytes())
        model = keras.saving.load_model(candidate, safe_mode=True, compile=False)
        assert model.count_params() == doc.parameters and model.input_shape == (
            None,
            30,
            126,
        )
        scores = model(np.zeros((1, 30, 126), dtype="float32"), training=False).numpy()
        assert scores.shape == (1, 5) and np.isfinite(scores).all()
print(
    "Reloaded six private checkpoints in a separate process without MediaPipe or source media."
)
