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
| `popsign-constructed-calibration-policy-v1.json` | `docs/reports/`                                |

The
[shared MediaPipe task lock](../../../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json)
comes from the same revision under `src/signlab/resources/extraction/models/`. It records the source
URLs, model cards, sizes, hashes and Apache-2.0 license of the external tasks. Only the setup
process uses those URLs. The current demo verifies the hand task only.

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

## Desktop detection and inference

[desktop-detection-v1.json](desktop-detection-v1.json) records the original desktop thresholds from
`src/core/config/thresholds.py`. The implementation follows
`frontends/live/segmentation/motion_segmenter.py` and the live controller. Motion is the mean
absolute change across 63 image coordinates in float32. Start on the third consecutive change of at
least 0.003 and end on the sixth consecutive change of at most 0.0015. The
[desktop feature plan](../../../packages/contracts/desktop/desktop-pos-vel-30-v1.json) sets the
ten-observation minimum and defines the 30 x 126 position and velocity input. Valid segments trigger
five frames of cooldown.

[comparison-models-v1.json](comparison-models-v1.json) pins each export's SHA-256, byte count,
preprocessing version, label order and decision policy for both live recognition and offline replay.
The [Dense](../../../tools/export_desktop_dense.py), [TCN](../../../tools/export_desktop_tcn.py) and
[LSTM](../../../tools/export_desktop_lstm.py) exporters pin the original Keras checkpoints. All
three share the five labels in the same order. They return the first maximum on valid input. No idle
or Other label was trained.

The historical candidate feature plan, calibration and live policies remain for isolated reference
and regression tests. They do not select models or modify desktop predictions.
