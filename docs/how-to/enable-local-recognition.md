# Turn on local recognition

The camera tools work without a model. Predictions need private exports of the original desktop
checkpoints and a hand tracker. Everything runs on your device.

## Start the camera tools

[Install the demo](../../apps/demo/README.md) first. From `apps/demo`, run

```sh
npm run demo
```

Open the printed URL, normally `http://127.0.0.1:4176/`. In **Live Recognition**, choose **Start
camera** and allow video access. Keep one hand in view, start at rest, make one gesture and pause at
rest again. **Camera Help** covers framing, permission errors and missed signs. **Stop camera**
releases the camera. Press Ctrl+C in the terminal to stop the server.

If the port is busy, run `npm run demo -- --port=4177`.

Without the private files, the page opens in **Preview only** and makes no predictions. **Record &
Annotate** still works. **Evaluation** needs both the exports and the tracker.

## Install the private exports

From the repository root, run the command for each original `sign_model_best.keras` checkpoint you
have. Use Python 3.12 with h5py 3.14.0, NumPy 2.5.2, ONNX 1.22.0 and ONNX Runtime 1.29.0.

```sh
python tools/export_desktop_dense.py "<run-000459-checkpoint>"
python tools/export_desktop_tcn.py "<run-000439-checkpoint>"
python tools/export_desktop_lstm.py "<run-000417-checkpoint>"
```

Each script checks the original file and the finished export. The launcher rejects any export that
does not match. Keep all weights private and restart after installing a model.

The launcher looks in `artifacts/comparison/` for exports and `artifacts/mediapipe/` for the hand
tracker, both under the repository root. If the tracker is missing, it can download the
[pinned file](../../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json). To work offline, put
`hand_landmarker.task` there yourself.

To use other directories, set `SIGNLAB_COMPARISON_ROOT` and `SIGNLAB_TASK_ROOT`, or pass paths. They
can be absolute or relative to `apps/demo`.

```sh
npm run demo -- --comparison-root="<export-directory>" --task-root="<task-directory>"
```

## Choose a model

The launcher selects the first installed model in this order.

| Original run           | Correct on labeled desktop attempts | Correct on reused clips | Private export       |
| ---------------------- | ----------------------------------: | ----------------------: | -------------------- |
| Dense + Attention #459 |                              74/101 |                   52/62 | `desktop-dense.onnx` |
| TCN #439               |                              69/100 |                   54/62 | `desktop-tcn.onnx`   |
| LSTM #417              |                              64/100 |                   51/62 | `desktop-lstm.onnx`  |

These counts come from uncontrolled sessions and cannot predict results for a new signer. The old
archive calls #459 `mamba`, but it uses dense layers and attention.

Open **Model settings** while the camera is stopped. **Compare on the same gesture** runs every
installed original on one movement. The primary model controls the headline and optional speech. Leave
comparison off for the least work per prediction. No video or gesture history is saved.

All three models share the same [detection rules](../reference/recognition.md#detection).

## Try the retrained model

Dense + Attention v2 is an optional, experimental comparison. Follow the
[export and verification steps](https://github.com/peterbucci/signlab-research/blob/main/studies/browser-candidate.md)
from [commit `edf0359`](https://github.com/peterbucci/signlab-platform/tree/edf03591cb8659acd5373175adfa4c7d7e61b4b2),
which still has the export tool. Then, from `apps/demo` in this checkout, supply the bundle and its
manifest SHA-256.

```powershell
node scripts/local.mjs --candidate-root="$bundle" --candidate-sha256="$pin"
```

In **Model settings**, check **Compare with Dense + Attention v2 (experimental)** and start the camera.
If setup fails in the browser, choose **Use original models**. If the launcher refuses the files, run
`npm run demo` without the two flags. The guided test and saved-attempt tools always use the originals.

## Next steps

- [Test recognition accuracy](test-recognition-accuracy.md)
- [Replay saved gestures](replay-saved-gestures.md) with the camera off
- [Measure browser performance](benchmark-the-browser.md)
