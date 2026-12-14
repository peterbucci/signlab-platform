# SignLab browser demo

Use Node.js 24.20.0 and npm 11.19.0. From the repository root, run the following commands.

```sh
cd apps/demo
npm ci
npm run demo
```

Open the printed loopback URL (normally `http://127.0.0.1:4176/`). Choose **Start camera** and allow
video access. **Stop camera** releases the camera. Press Ctrl+C in the terminal to stop the server.
Use `npm run demo -- --port=4177` if the default port is busy.

On a clean checkout, **Preview only** lets you check camera access without making predictions. For
UI development with Vite hot reload, use `npm run dev`. Neither mode requires Python or a research
API.

## Enable local recognition

The development bundle is for local evaluation only. The launcher looks for
`artifacts/story37-parity-bundle/manifest.json` and the files it lists under the repository root.
Keep the entire bundle private. To use another location, pass the directory containing the manifest
from `apps/demo` with `npm run demo -- --bundle-root="<bundle-directory>"`.

With a valid bundle, the launcher looks for `hand_landmarker.task` and `pose_landmarker_lite.task`
in the repository's `artifacts/mediapipe/` directory. It can download missing tasks from the
[pinned sources](resources/mediapipe-tasks-1.0.1.lock.json) during setup. For offline setup after
installing dependencies, supply both directories explicitly.

```sh
npm run demo -- --bundle-root="<bundle-directory>" --task-root="<task-directory>"
```

Replace the placeholders with absolute paths or paths relative to `apps/demo`. The same settings are
available through `SIGNLAB_BUNDLE_ROOT` and `SIGNLAB_TASK_ROOT`.

Missing inputs leave the demo in preview mode. An integrity failure stops startup. Restore the
original files and restart without changing the pinned hashes. Look for **Recognition** before
trying a gesture. The browser can cache verified bundles for reuse. Clear site data on a shared
device after testing.

### Choose a local model

**Dense + Attention #459** is the default when its verified export is installed. Otherwise the demo
selects **Hand-local TCN**. Use **Model** above the camera while stopped. The next start creates a
fresh tracker and runs the selected classifier. The demo saves no video or gesture history.

| Model                  | Model input          | Reason to compare                                                     |
| ---------------------- | -------------------- | --------------------------------------------------------------------- |
| Hand-local TCN         | 64 steps, 126 values | Low inference cost and a learned Other class                          |
| Attention GRU          | 64 steps, 134 values | Can use hand position relative to the shoulders                       |
| Dense + Attention #459 | 30 steps, 126 values | Original desktop model using single-hand image positions and velocity |

**Desktop mode** requests 30 FPS. The browser tracks one hand and skips pose estimation. All 21 hand
landmarks contribute x, y and z motion. The clip starts on the third consecutive moving frame and
ends after six quiet frames. Visible settling frames stay in the clip. Missing hands count toward
settling without adding rows. A clip with at least ten observations goes to the classifier, followed
by five frames of cooldown. The highest scoring of five labels wins even for ambiguous motion.
Browser MediaPipe Tasks and the original Python Hands tracker can produce different landmarks, and
the actual camera rate depends on the device.

**Hand-local TCN** and **Attention GRU** use the two-hand and pose pipeline with a 20 FPS target.
Their provisional decision rule requires a score of at least 50% and a lead of at least 10
percentage points. Otherwise the app shows **Uncertain**.

**Compare on the same gesture** is available with TCN or GRU selected. The two-hand detector
supplies one clip to every installed classifier. Each uses its own feature transform and decision
rule. #459 skips short clips and clips involving multiple hands. Select #459 by itself to test the
original desktop gesture boundaries. The primary model controls the headline and optional speech.
Extra classifiers can increase latency. Model scores alone cannot establish accuracy.

The launcher looks for optional files under the repository's ignored `artifacts/comparison/`. Use
`attention-gru.onnx` for the unchanged `model.onnx` from the
[PopSign GRU compatibility run](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/reports/popsign-legacy-gru-compatibility-v1.md).
To recreate `desktop-dense.onnx`, run `python tools/export_desktop_dense.py <verified-keras-file>`
at the repository root with the dependencies listed in the
[script](../../tools/export_desktop_dense.py). Only the pinned source works. Use
`--comparison-root=<directory>` or `SIGNLAB_COMPARISON_ROOT` for another private directory. Missing
optional files are omitted. Incorrect sizes or digests fail verification. Keep weights private and
restart the local server after installing exports.

## Recognition under load

Tracking continues while a sign is being classified. The landmark worker accepts one active frame
and one replaceable pending frame. The classifier accepts one decision at a time. If a second event
finishes before a response arrives, the demo asks you to repeat the sign and suppresses the
superseded response. A gap over 100 ms interrupts active tracking. Normal hand withdrawal can still
end a sign.

The [fallback policy](resources/live-overload-v1.json) leaves the camera rate, resolution, model and
detector settings unchanged. It limits landmark history to the detector window and 528 frames. A
reply older than 450 ms from submission on either the processing or media clock is withheld. This
safety limit is separate from the stricter p95 presentation targets. After one second of steady
input or a fresh classification the warning clears. If a classifier stalls for two seconds, the
camera stops. Choose **Retry setup** and start the camera again.

During recognition, **Speak recognized signs on this device** uses a local English voice when
available. Speech starts off, skips uncertain signs and stops when the session ends.

The synthetic replay tests for [#16](https://github.com/peterbucci/signlab-platform/issues/16)
retain both signs with identical boundaries during a 380 ms classification. At 520 ms the first
decision expires, a retry appears and the second sign remains intact. Simulated 150 and 250 ms
stalls during onset, motion or settling each cost one sign and prompt a retry. These results
describe the scripted workload only. Real signing still needs annotated evaluation.

## Verify from `apps/demo`

Run the public checks in order. The browser tests use Playwright Chromium and a generated camera.

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run test:staging
npm run build
npx playwright install chromium
npm run test:browser
```

The build checks the model-free `dist/` output. The browser smoke test exercises permission denial,
retry, stop and navigation. With the private assets available, also run the following check.

```sh
npm run test:local -- --bundle-root="<bundle-directory>" --task-root="<task-directory>"
```

This check starts its own server and exercises tamper rejection, cache recovery, worker cleanup and
network isolation. MediaPipe processes generated frames. The ONNX worker receives a separate
synthetic landmark sequence with an expected decision of `yes`. With optional models installed, this
check also exercises each selection and compares their outputs on identical landmarks. Use
`npm run test:local -- --canvas=chromium` to supply only canvas-generated frames. Assess real
gesture accuracy and latency separately using the [performance protocol](../../docs/PERFORMANCE.md).

### Stress worker scheduling

With the same local assets in the default directories or set through the environment variables
above, run `node browser/scheduling.mjs`. This Chromium check uses the real workers with synthetic
pixels and controlled timestamps. It repeats 24 callbacks at 50 ms source intervals, first idle and
then toggling the React mirror control on every callback. Holding each initial worker reply for a
burst of six inputs forces eight processed and sixteen replaced frames per pass. The check also
stops with both slots full, restarts and delivers a stale reply. Worker time excludes the injected
delay. The transport estimate includes it. Use these counts to verify scheduling only.

## Replay a delayed recognition session

From `apps/demo`, run `node benchmark/replay.mjs` for the JSON report. Run
`npm test -- src/performance/controlledReplay.test.ts src/performance/replayScoring.test.ts` to
check the expected outcomes. These commands use no camera, media files or model weights.

Each of the 19 synthetic trials goes through the live landmark queue, detector, live decision policy
and session. A virtual clock delivers scripted hand landmarks and completion times. Fixed scores
derived from hand position stand in for the neural network. Compare each trial with its unloaded
counterpart on the identical media timeline. This measures scheduling effects only. The separate
browser benchmark exercises vision and rendering.

The [#15](https://github.com/peterbucci/signlab-platform/issues/15) baseline exposed two failures. A
380 ms classification of the first sign discarded one outstanding landmark reply and seven new
frames. The session missed the second sign. A 150 ms stall at onset produced a late unmatched
prediction. The tests also exercise seeded jitter, occlusion, dropped frames, the 100 and 101 ms gap
boundary and stalls at onset, during motion and while settling.

### Score timed events

`scoreReplay(session, trial, reference?)` in [replayScoring.ts](src/performance/replayScoring.ts)
implements the [matching protocol](../../docs/PERFORMANCE.md#verify-detection-under-load). Use one
approved development session at a time. Annotation intervals are half-open, in absolute media
microseconds. The scorer subtracts `sourceStartUs`. Pass original frame timestamps in
`sourceTimesUs`, relative to the start of the file before simulated losses. Never reset the origin
to the first frame received after startup. An increasing webcam clock alone cannot prove that
playback has not looped.

The scorer rejects repeated, reversed and out-of-range timestamps. Check `coverage.complete` before
using any result. Truncation and interior gaps leave all annotations in the denominator. Use the
same clock for decision boundaries and optional presentation estimates. Missing times stay missing.
Only accepted targets can match. The false activation rate uses unmatched, nonduplicate targets
whose midpoint falls inside a known inactive or other interval. The rate is unavailable for
incomplete playback or zero negative duration. The paired agreement fraction requires the same label
and both boundaries within one frame of the unloaded prediction. Only publish reviewed aggregates.
Keep session identities, recordings and traces private.

### Measure a reviewed development session

Run `node benchmark/annotated.mjs <development-manifest> <zero-based-session-index>` with Python
3.10+ on the path. This first runs the [offline review checks](../../docs/EVALUATION.md). A
development session can be evaluated before the corpus meets the coverage target. The file is read
locally after worker setup. The benchmark supplies 640 × 480 Y4M frames once at 20 FPS through the
same capture, tracking, classification and presentation code as live mode. The synthetic preview is
a placeholder. Missing callbacks are skipped on the original timeline. Incomplete coverage, no
decisions or missing presentations cannot establish release readiness. Only the aggregate pass and
score leave the page. Never publish unreviewed reports.

### Compare a recording across installed models

Run `node benchmark/annotated.mjs <development-manifest> 0 --models` to evaluate the same approved
recording with each primary in isolation. Each pass starts fresh, so frame delivery can differ.
Inspect coverage alongside misses, false activations, abstentions and latency. This development
report cannot qualify a release. Use the live comparison checkbox when identical detected frame
sequences are required. The `--models` and `--paired` flags are separate modes. #459 runs its
single-hand detector on the same 20 FPS recording. Its 30 FPS target does not add source frames.

## Measure camera performance

Run `npm run --silent benchmark:reference -- --pairs=1 --seconds=3` for a short check with the
verified Hand-local TCN. Add `--desktop` for #459 with a generated 30 FPS camera, one hand and no
pose. Omit the pair count and duration for three cold/warm pairs of 60 seconds each. The
[benchmark guide](../../docs/PERFORMANCE.md) explains the simulated camera, optional approved video,
separate synthetic classifier test and timing fields. Both normal demo modes leave the benchmark
recorder disabled.
