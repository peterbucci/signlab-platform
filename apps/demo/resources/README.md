# Demo runtime resources

The files in the two tables below are byte-for-byte copies from
[SignLab at c923c4a](https://github.com/peterbucci/signlab/tree/c923c4ae82e87f558ca1196b4861b581de29fa13).
The SignLab sources use the [MIT license](../LICENSE). Keep line endings and JSON formatting intact.
The parity tests verify SHA-256 against the original file bytes.

## Runtime and staging

| File                                             | Original directory in SignLab                  |
| ------------------------------------------------ | ---------------------------------------------- |
| `browser-model-bundle-manifest-1.schema.json`    | `src/signlab/resources/model_bundles/schemas/` |
| `candidate-event-detector-v1.json`               | `configs/evaluation/`                          |
| `hand-local-64-1.default.json`                   | `src/signlab/resources/features/config/`       |
| `landmark-quality-policy-1.default.json`         | `src/signlab/resources/quality/config/`        |
| `mediapipe-extraction-config-1.default.json`     | `src/signlab/resources/extraction/config/`     |
| `mediapipe-tasks-1.0.1.lock.json`                | `src/signlab/resources/extraction/models/`     |
| `popsign-constructed-calibration-policy-v1.json` | `docs/reports/`                                |

The MediaPipe task lock records the source URLs, model cards, sizes, hashes and Apache-2.0 license
of the external tasks. Only the setup process uses those URLs. During startup the browser verifies
the two task files served from its own origin.

## Test evidence

| Local file relative to the demo                       | Original directory in SignLab                   |
| ----------------------------------------------------- | ----------------------------------------------- |
| `resources/popsign-tcn-native-onnx-parity-v1.json`    | `docs/reports/`                                 |
| `fixtures/browser-model-bundle-manifest.example.json` | `src/signlab/resources/model_bundles/examples/` |
| `fixtures/candidate-event-stream-v1.json`             | `tests/fixtures/public/events/`                 |
| `fixtures/candidate-runtime-goldens-v1.json`          | `tests/fixtures/public/parity/`                 |
| `fixtures/live-post-landmark-v1.json`                 | `tests/fixtures/public/replay/`                 |

The fixture paths embedded in the JSON identify the original source. Tests resolve each resource
inside this app. [The test probe](../src/inference/runtimeProbe.ts) generates the deterministic ONNX
graph from SignLab's `tests/test_candidate_runtime_goldens.py` in memory. Its SHA-256 must match the
public golden before its outputs are compared. This exercises the WASM runtime and preprocessing.
Measuring sign recognition accuracy requires separate annotated sessions.

## Live detection

For Dense + Attention #459, [desktop-detection-v1.json](desktop-detection-v1.json) records the
original desktop thresholds from `src/core/config/thresholds.py`. The implementation follows
`frontends/live/segmentation/motion_segmenter.py` and the live controller. Motion is the mean
absolute change across 63 image coordinates in float32. Start on the third consecutive change of at
least 0.003. End on the sixth consecutive change of at most 0.0015. The desktop feature plan sets
the ten-observation minimum. Valid segments trigger five frames of cooldown.

For TCN, GRU and shared comparisons the browser verifies the original segmenter before applying the
local [`live-detection-v1.json`](live-detection-v1.json) policy. It compares palm speed with the
second-fastest fingertip speed relative to the palm. This allows two moving fingers to start a
gesture. A single errant tip cannot start one. The noise floor is 4,000 millionths of a normalized
image coordinate per sample, measured as the sum of absolute x and y changes.

Live smoothing weights the newest speed at 75%. After 100 ms of settling, a new sign can start
immediately. Source interruptions and maximum-duration cutoffs still require cooldown. Reference
replay keeps the original palm-only motion, smoothing, settling and cooldown rules. These live
settings are experimental. The deterministic tests cover timing and boundaries. They cannot
establish accuracy or false activation rates on signers.

## Local model comparison

[comparison-models-v1.json](comparison-models-v1.json) pins the exact byte counts and SHA-256
digests of the private PopSign attention GRU and the
[reproducible #459 export](../../../tools/export_desktop_dense.py). The GRU uses the combined
64-step hand and shoulder representation. Synthetic tensor hashes in the preprocessing tests cover
the Python feature transforms. The desktop model uses
[desktop-pos-vel-30-v1.json](desktop-pos-vel-30-v1.json), including the original normalization and
smoothing. These model exports are for local development only.

The verified constructed calibration policy remains part of the original bundle and the archived
parity checks. The desktop predictor has no idle label for this export, so #459 always returns the
first highest-scoring label on a valid clip, including in comparison mode. For TCN and GRU,
[live-decision-v1.json](live-decision-v1.json) uses raw class scores, a minimum winning score and a
minimum margin over the runner-up. These thresholds are provisional. Calibrate on separate
development sessions before evaluating on held-out signers.
