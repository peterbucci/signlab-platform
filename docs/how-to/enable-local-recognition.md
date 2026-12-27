# Turn on local recognition

The local camera tools work without a model. Predictions need private exports of the original
desktop checkpoints and a hand tracker. Everything runs on your device.

## Start the camera tools

[Install the demo](../../apps/demo/README.md) first. From `apps/demo`, run

```sh
npm run demo
```

Open the printed loopback URL (normally `http://127.0.0.1:4176/`). In **Live Recognition**, choose
**Start camera** and allow video access. Keep one hand in view. With recognition enabled, start at
rest, make one gesture and pause at rest again. Choosing a prompt changes the instructions only.
**Camera Help** covers framing, permission errors and missed signs. Camera controls sit below the
preview or beside it on short landscape screens. Open **Model settings** below the camera to select
a model or compare several on one movement. Expand **Tracking details** under the prediction to see
frame counts. **Stop camera** releases the camera. Press Ctrl+C in the terminal to stop the server.
Use `npm run demo -- --port=4177` if the default port is busy.

On a clean checkout, **Preview only** lets you check camera access without making predictions.
**Record & Annotate** works without recognition assets. **Evaluation** requires the exports and
tracker below. The tools run without Python or a research API. Only creating the exports needs
Python. See the [old local bookmarks](../reference/routes.md#old-local-bookmarks) for earlier page names.

## Install the private exports

Use the original private desktop checkpoints for local evaluation. The launcher verifies the exports
in `artifacts/comparison/` and the hand tracker in `artifacts/mediapipe/` under the repository root.
Without any desktop exports, recognition stays off. The earlier SignLab TCN bundle and GRU export
are ignored, including previously cached versions. Installing the verified hand tracker alone
enables camera preview only.

From the repository root, run the command for each available original `sign_model_best.keras`
checkpoint. Use Python 3.12 with h5py 3.14.0, NumPy 2.5.2, ONNX 1.22.0 and ONNX Runtime 1.29.0.

```sh
python tools/export_desktop_dense.py "<run-000459-checkpoint>"
python tools/export_desktop_tcn.py "<run-000439-checkpoint>"
python tools/export_desktop_lstm.py "<run-000417-checkpoint>"
```

Each script authenticates the original archive, rebuilds the inference graph, compares 32 synthetic
inputs against an independent NumPy calculation and verifies the reviewed export digest. The
launcher rejects mismatched exports. Keep all weights private and restart after installing a model.

### Use other directories

For offline setup supply `hand_landmarker.task`. If the default location is empty the launcher can
fetch it from the
[pinned source](../../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json). To choose other
directories use `SIGNLAB_COMPARISON_ROOT` and `SIGNLAB_TASK_ROOT`, or run from `apps/demo` with
explicit paths. Paths may be absolute or relative to `apps/demo`.

```sh
npm run demo -- --comparison-root="<export-directory>" --task-root="<task-directory>"
```

## Choose a model

The launcher offers installed exports in this order and selects the first one available. The
[original experiments](https://github.com/peterbucci/signlab-research/blob/main/records/migration.md#what-is-available-immediately) used the same
repeatedly inspected clip split. The desktop feedback sessions were separate and uncontrolled. Their
counts help choose a starting point and cannot predict performance for a new signer.

| Original run           | Correct on labeled desktop attempts | Correct on reused clips | Private export       |
| ---------------------- | ----------------------------------: | ----------------------: | -------------------- |
| Dense + Attention #459 |                              74/101 |                   52/62 | `desktop-dense.onnx` |
| TCN #439               |                              69/100 |                   54/62 | `desktop-tcn.onnx`   |
| LSTM #417              |                              64/100 |                   51/62 | `desktop-lstm.onnx`  |

Only four original runs had scored desktop attempts. GRU #354 scored 45/100 live despite getting
53/62 on clips. The shortlist prioritizes live results. The historical registry called #459 `mamba`,
but its saved graph uses dense layers and attention.

Open **Model settings** while the camera is stopped. **Compare on the same gesture** runs the
installed originals on one shared v1 tensor. The primary controls the headline and optional speech.
Leave comparison off for the least work per prediction. Only the selected models load on camera
start. **Live Recognition** saves no video or gesture history.

See [how a gesture is detected](../reference/recognition.md#detection) for the rules all three
models share.

## Try the retrained model

Dense + Attention v2 (seed 42) is an optional comparison in **Live Recognition**. Follow the
[private export and verification steps](https://github.com/peterbucci/signlab-research/blob/main/studies/browser-candidate.md) to obtain a
reviewed bundle and its manifest SHA-256. The export tool is not on `main`. Run it from
[commit `edf0359`](https://github.com/peterbucci/signlab-platform/tree/edf03591cb8659acd5373175adfa4c7d7e61b4b2). Then, from `apps/demo` in this checkout,
supply both values at startup.

```powershell
node scripts/local.mjs --candidate-root="$bundle" --candidate-sha256="$pin"
```

Open **Model settings** and check **Compare with Dense + Attention v2 (experimental)**. Start the
camera. Compare the primary and experimental guesses for the same gesture under **Last prediction**.
**Compare all original models** independently adds the other originals. Stop the camera and clear
the v2 checkbox to return to the originals. If setup fails in the browser, choose **Use original
models**, then start the camera again. If the launcher refuses the private files, run `npm run demo`
without the two flags. The guided test and saved-attempt tools keep their original models.

## Next steps

- [Test recognition accuracy](test-recognition-accuracy.md)
- [Compare saved attempts](replay-saved-gestures.md) with the camera off
- [Benchmark the browser](benchmark-the-browser.md)
