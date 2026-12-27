# Desktop hand features

Both versions produce 30 × 126 float32 values. The model catalog binds each checkpoint
to the exact `format` value in its plan. A change in transform semantics needs a new version.

| Plan | Wrist subtraction | Intended use |
| --- | --- | --- |
| [v1](desktop-pos-vel-30-v1.json) | Historical blockwise subtraction in both normalization steps | Live and replay inputs for Dense + Attention 459, TCN 439 and LSTM 417 |
| [v2](desktop-pos-vel-30-v2.json) | Subtract the wrist vector once, matching X, Y and Z for every joint | Offline experiments and the [opt-in retrained Dense comparison](https://github.com/peterbucci/signlab-research/blob/main/studies/browser-candidate.md) |

## Why two versions exist

The historical code flattened each hand as interleaved XYZ triples. Its first subtraction
repeated wrist X across 21 columns, then Y across 21 and Z across 21. It measured hand size
between points 0 and 9 in that intermediate array and repeated the subtraction using its
new first triple. A shift of the entire hand could therefore change its apparent shape.
V1 preserves these calculations so the original exports can still serve as references.

The original training pipeline also centered, scaled and smoothed before selecting 30 samples
by nearest index. The original live controller interpolated to 30 samples first, which made
the later selection a no-op. V1 reproduces that **live** path. Both implementations of v2
use the same interpolation-first order. This lets the paired experiment hold timing constant
while comparing the two centering methods. Rebuild training features from raw observations.
Applying v2 to saved v1 features or pairing v2 with the old weights invalidates the comparison.

## Processing order

1. Use one unmirrored hand in capture order. Supply at least 10 observed frames of 21 image
   landmarks in XYZ order as float32. The caller handles clip boundaries, lost tracking and
   resets. Omit absent hands. Never pad a short gesture with invented observations.
2. Interpolate each of the 63 columns at 30 uniformly spaced sample indices, including both
   endpoints. Round indices to float32, interpolate in double precision and store float32.
3. In v2, subtract landmark 0 from all 21 points along the corresponding axes. Divide by
   the length of the centered landmark 9 vector, with a minimum scale of 0.000001.
   For v1 use the historical procedure above and the same scale floor.
4. Average each position over three frames, repeating the endpoint at each edge. Append
   63 velocities computed by central differences per resampled frame, with one-sided
   differences at the endpoints.
5. Standardize each of the 126 channels within the clip. Subtract the mean and divide by the
   population standard deviation plus 0.000001. Keep the output in row-major float32 order.

## Verification

The [Python stage](../../../services/worker/src/signlab_worker/desktop_preprocessing.py) takes
`preprocess_desktop(observations, version="v2")` with an array of shape `(N, 21, 3)`.
The [browser transform](../../../apps/demo/src/inference/desktopPreprocessing.ts) takes
`preprocessDesktop(frames, "v2")` with the same observations in timestamped frames.
The demo selects v1 automatically for the existing exports.

For interactive use after `uv sync --locked`, run `uv run --locked --directory src python`
from `services/worker`. This puts the worker source on the import path. Try a synthetic
hand with all joints at the wrist to check the scale floor.

```python
import numpy as np
from signlab_worker.desktop_preprocessing import preprocess_desktop

observations = np.zeros((10, 21, 3), dtype=np.float32)
features = preprocess_desktop(observations, version="v2")
assert features.shape == (30, 126) and np.isfinite(features).all()
```

[Frozen SHA-256 values](feature-goldens.json) cover every little-endian float32 output byte for
10, 30 and 43 synthetic observations. The v1 values come from the original live pipeline with
NumPy 2.2.2. The v2 values come from the corrected Python transform. Both test suites also
translate the input by (-0.05, 0.03, 0.1) and check v2 within 0.00005 absolute error on these
fixtures. This tolerance accounts for float32 rounding. These tests establish feature parity
on known inputs. Recognition quality needs separately evaluated, compatible checkpoints.

Run from the repository root with Python 3.12, uv 0.12.6 and the demo toolchain.

```sh
cd services/worker
uv sync --locked
uv run --locked ruff check src tests
uv run --locked ruff format --check src tests
uv run --locked mypy src tests
uv run --locked pytest -q
cd ../../apps/demo
npm ci
npm test -- desktopPreprocessing
```
