# Dense + Attention v2 in the local browser

**Keep Dense + Attention #459 as the default.** The retrained v2 model can run alongside it
in [Live Recognition](../../apps/demo/README.md#try-the-retrained-model-locally). In one guided
session v2 gained six correct **Yes** responses and two **No** responses, but lost three
**Hello** responses. All three became **Thank you**. Use the comparison to inspect those
disagreements before considering a change to the default.

The [#66 selection](centering-results.md#independent-guided-replay) nominated only Dense v2,
seed 42. TCN and LSTM did not meet the selection rule. This is a private development trial
under [#67](https://github.com/peterbucci/signlab-platform/issues/67). The public site
contains no classifier. The provider test split stays closed.

## Replay of the same 60 prompts

One signer, one session, ten attempts per sign. The first automatic prediction counts.
Both models saw identical raw clips. Each model's preprocessing ran separately in the same
browser worker. This reuses the [#64 replay](centering-protocol.md#replay-a-completed-validation-study)
from selection. It checks the port and adds no independent evidence about other signers.

| Sign | Original correct | V2 correct | Missed by both | Extra guesses per model |
| --- | ---: | ---: | ---: | ---: |
| Hello | 10 | 7 | 0 | 0 |
| No | 7 | 9 | 0 | 1 |
| Please | 8 | 8 | 1 | 0 |
| Thank you | 7 | 7 | 0 | 2 |
| Yes | 4 | 10 | 0 | 0 |
| Total | 36/50 (72%) | 41/50 (82%) | 1 | 3 |

Eight first guesses improved and three regressed. The shared detector produced no guess on
one Please prompt, no activations in five idle prompts and nine false activations across
all five ordinary movement prompts. Both classifiers choose a label for every accepted clip.
The comparison cannot recover a missed event or fix those false triggers. The original and
retrained runs also used different training data. Only the [matched v1 and v2 fits](centering-results.md)
isolate the effect of wrist centering.

All 61 clips, including extra guesses and controls, had the same top label across Keras,
native ONNX Runtime and the experimental browser worker. The test compares all 305 scores
for each pair, with absolute tolerance 0.0001 and exact first-maximum decisions. Maximum
absolute errors were 4.18 × 10⁻⁷ or less between Keras and native ONNX, and 2.99 × 10⁻⁷ or
less between the browser and either Python path. The original browser model reproduced
each saved label and top score exactly (allowed absolute error 0.00001).

## Separate 30 FPS check

Four one-minute passes on one Windows machine (Intel Core i9-14900HX, headless Chromium
151.0.7922.34, single-threaded WASM). Each pass used a fresh browser context and the same
640 × 480 paced canvas. The page went offline after setup. The real MediaPipe worker ran
on generated pixels without a person. After tracking, the harness injected the same 40
synthetic hand sweeps by source time. It preserved skipped frames and camera timestamps.
Each sweep ended in hand withdrawal. The original detector, inference worker, React view and
[presentation estimate](../reference/performance.md) ran normally.

| Pass | Models | Processed FPS | Lost / source | Gap p95 / max (ms) | Request to reply p95 (ms) | Motion end to visible p50 / p95 (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Original | 29.98 | 1 / 1,801 | 34.6 / 66.5 | 2.4 | 227.6 / 234.4 |
| 2 | Original + v2 | 29.98 | 1 / 1,801 | 34.6 / 67.3 | 2.3 | 232.5 / 239.8 |
| 3 | Original + v2 | 29.98 | 1 / 1,801 | 34.7 / 66.4 | 3.2 | 229.2 / 240.4 |
| 4 | Original | 29.93 | 4 / 1,801 | 34.6 / 66.6 | 1.8 | 228.5 / 235.4 |

Each pass finalized, classified and presented all 40 motions exactly once. No late replies,
missing callbacks, classification drops or gaps over 100 ms occurred. All seven lost frames
were pending frames replaced by newer ones. The latency estimate starts with the last
retained moving frame and includes six settling frames and a paint opportunity. The two
comparison passes had about 5 ms higher p95 latency. These short runs cannot establish the
cause of that difference or a frame-loss advantage. Real hand tracking under motion, human
annotations of gesture end, other devices and concurrent training remain unmeasured here.

## Reproduce locally

The reported #66 study predates the split receipt. Reproduce that export with
[the original #97 code](https://github.com/peterbucci/signlab-platform/tree/43bea7941331d0eb5a504e005046e160cb62b162)
and the recorded worker environment. New studies also verify the pinned `inputs/split.json`
and v2 replay review. Keep historical protocols and source hashes intact.

Keep inputs, outputs and the manifest pin private. Start from the repository root in
PowerShell with the [completed study and reviewed replay](centering-protocol.md), the original Dense
export and [hand tracker](../../apps/demo/README.md#enable-local-recognition). Set `$study`
to the completed grid directory containing `protocol.json`, `$selection` to its final
development replay results JSON, `$replay` to the corresponding paired JSON and `$out` to
a fresh absolute directory outside any checkout. The replay review defaults to
`review.json` beside the paired JSON. Supply `--review` if stored elsewhere.

```powershell
$env:PYTHONPATH = "$(Resolve-Path packages/storage/src);$(Resolve-Path services/worker/src)"
uv run --project services/worker --locked --with onnx==1.22.0 --with onnxruntime==1.29.0 python tools/export_browser_candidate.py --study $study --selection $selection --replay $replay --output $out
```

[The private exporter](../../tools/export_browser_candidate.py) verifies the selection, study,
run and checkpoint hashes and repeats the selected model's results. It builds the worker
architecture, loads only the verified weights and reuses the Dense graph conversion.
The historical export commands, pinned hashes and files stay unchanged. The successful
export prints a manifest SHA-256. Save that trusted value separately. A digest calculated
from an arbitrary replacement manifest cannot establish its origin.

Set `$pin` to the printed 64 lowercase hex digits. From the repository root, with the
demo's locked dependencies and Playwright Chromium installed, run these checks.

```powershell
$bundle = Join-Path $out bundle
Set-Location apps/demo
node benchmark/experimentalReplay.mjs --candidate-root="$bundle" --candidate-sha256="$pin" --replay="$replay" --parity="$out\parity.json" --output="$out\browser.json"
node benchmark/experimentalLive.mjs --candidate-root="$bundle" --candidate-sha256="$pin"
node scripts/local.mjs --candidate-root="$bundle" --candidate-sha256="$pin"
```

Review the aggregate report before sharing. The parity file holds per-clip probabilities.
The launcher keeps it, the model manifest and the source records off the server. Only the
verified ONNX bytes are staged on loopback, and the browser requests them only when the
comparison is checked. With the camera stopped, clear the checkbox to remove the trial.
Restart without flags for an originals-only server. No experiment is enabled by a URL.

## Compatibility and rollback

The [local contract](../../apps/demo/resources/experimental-v1.json) fixes the version and
digest of the corrected plan, float32 input (1 × 30 × 126), float32 output (1 × 5),
vocabulary order and decision policy. The private manifest adds the model size and digest
and binds the source run, checkpoint, protocol, validation, selection and replay. Setup
rejects a wrong pin, incompatible declarations and missing or changed assets. The worker
checks the transferred bytes and its own plan before opening the session. Equal shapes
do not allow sharing a v1 tensor with v2.

The [compatibility check](../../apps/demo/src/modelBundle/experimental.ts) requires the declared
streams, feature recipe and timing policy. The default runtime supplies one primary hand.
[The separate #77 trial](https://github.com/peterbucci/signlab-platform/issues/77) must
supply its own runtime for a second hand or pose. Missing streams cannot be filled in.

From the repository root, `python -B -m unittest discover -s tests` checks the exporter
against synthetic inputs and the browser contract. In `apps/demo`, run `npm test`,
`npm run test:staging`, `npm run build` and `npm run test:browser`. The offline browser test
uses synthetic ONNX graphs with distinct winners. It exercises all original selectors,
opt-in, switching back, absent or swapped bytes, worker and camera shutdown, explicit
recovery and exclusion from the visitor build.

Keep [isolated qualification](https://github.com/peterbucci/signlab-platform/issues/17),
[contention testing](https://github.com/peterbucci/signlab-platform/issues/34) and
[distribution review](https://github.com/peterbucci/signlab-platform/issues/33) separate.
No weight or recording is approved for publication by this result.
