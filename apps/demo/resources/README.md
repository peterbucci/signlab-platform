# Demo runtime resources

The JSON files here and in [fixtures](../fixtures/) are byte-for-byte copies from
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
