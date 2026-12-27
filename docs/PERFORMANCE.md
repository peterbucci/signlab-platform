# Browser performance and gesture detection

An additional missed gesture under normal load blocks release. The browser must keep recognizing gestures when the experiment API is unavailable or training is busy. Camera frames, landmarks and predictions stay on the device. Model downloads finish before recognition starts.

## Historical SignLab reference

The [SignLab reference run](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/reports/browser-reference-v1.md) used Chromium on one Windows laptop with a generated 640 × 480, 20 FPS camera containing no person. Cold startup took 2.33 seconds with 11.6% frame drops. Warm startup took 0.98 seconds with no observed drops. Synthetic event inference took 0.9 ms at the warm 95th percentile. That timer covered preprocessing, ONNX and the decision policy. It excluded capture, landmark extraction, segmentation, worker transfers and rendering.

The earlier [detector configuration](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/configs/evaluation/candidate-event-detector-v1.json) allows a 100 ms gap and two unusable frames. Exceeding either limit can interrupt a gesture. Settling takes 200 ms before a normal event is finalized. A fast classifier alone cannot protect detection.

## Guided accuracy and classifier checks

Use the [guided accuracy test](../apps/demo/README.md#guided-accuracy-test) to compare the
installed classifiers on a shared camera stream. Each sign appears once per round across ten
shuffled rounds. Score the first visible guess against the requested sign, including missed
attempts. Ordinary motion and stillness have separate checks. The resulting report assumes the
signer followed the prompts. It cannot identify the exact end of a sign or explain why an
attempt produced no visible result. Use [reviewed replay](EVALUATION.md) for those measurements.

Use automatic pacing for continuous timing comparisons. Manual review allows a one-second
settling interval after each prompt and suspends capture before rendering the review. The preview
and loaded workers remain available. Resuming resets the motion baseline and frame gap counters.
Time spent reviewing and preview frames during the pause are excluded from the measured interval.
Compare runs with the same pacing. Separate diagnostic downloads contain private coordinates and
must stay out of benchmark reports.

The offline Chromium integration run completed 50 prompted signs and ten no-sign checks.
The harness injected one identical synthetic landmark sweep on each sign. Dense and TCN always
returned No. LSTM always returned Hello. The exported counts agreed with those predictions,
including ten correct and forty incorrect per model, with no missed or extra guesses or control
activations. This deliberately tests the scorer when predictions disagree. The injected
landmarks bypass image-based hand tracking. Do not use these percentages to choose a model.

A separate offline check reused the same 62 preprocessed test inputs for each verified desktop
export. Both native ONNX Runtime 1.29.0 on CPU and the browser's inference engine with
single-threaded ONNX Runtime Web 1.29.0 on WASM reproduced all 186 saved top labels. In
Chromium 151.0.7922.34, the largest absolute difference from the original 930 class
probabilities was below 0.00000042. The browser ran offline. Counts below are correct
predictions over the number of examples. These are historical development results.

| Checkpoint | Hello | No | Please | Thank you | Yes | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense + Attention #459 | 11/12 | 11/14 | 11/11 | 9/11 | 10/14 | 52/62 |
| TCN #439 | 10/12 | 12/14 | 11/11 | 10/11 | 11/14 | 54/62 |
| LSTM #417 | 10/12 | 12/14 | 10/11 | 8/11 | 11/14 | 51/62 |

The original split was reused during model development. An exact float32 tensor comparison
found one input repeated across training (3 rows), validation (4) and test (4). Those four test
rows have three different labels. The counts above preserve the original denominator. These
examples bypass the camera, tracker and detector. Keep the default unchanged pending a
comparison on independently labeled signs.

### Cost of optional gesture review

From `apps/demo`, run `npm run test:local -- --diagnostics` with all three verified desktop
models. The browser alternates the order of three off/on pairs, one completed sign prompt per
pass. Each pass uses a generated 640 × 480 canvas at 30 FPS and injects the same 23-frame
landmark sequence after tracking. The detector retained the same ten samples and all three
models matched their expected labels and scores in both modes. This comparison used automatic
pacing with review after camera shutdown.

| Headless Chromium 151.0.7922.34 | Median processed FPS | Dropped frames across three passes | Median finalization to display |
| --- | ---: | ---: | ---: |
| Initial review implementation, off | 29.84 | 0 | 38.8 ms |
| Initial review implementation, on | 29.78 | 0 | 43.9 ms |
| Prediction tabs and downloads, off | 29.85 | 0 | 47.6 ms |
| Prediction tabs and downloads, on | 29.84 | 0 | 46.2 ms |

With prediction tabs available, enabling capture changed the median by -0.01 FPS and -1.4 ms
to display. The earlier pair showed -0.06 FPS and +5.1 ms. Each mode had one pending frame per
stop. The latency difference changed direction across runs. These short passes include browser
scheduling and paint variability and cannot establish a stable effect on latency. File creation
happens only on request during review, outside these timing measurements. This check cannot
measure physical sign-end latency or tracker accuracy and cannot qualify a device.

The separate offline `npm run test:local -- --manual` check sends two sweeps during one prompt.
The second sweep mirrors the first. The latest prediction updates while the first score stays
fixed. The next prompt has no hand and records a miss for each model. The test checks that no
new frames reach the workers during the pause, the first attempt downloads identically when
revisited, and the aggregate summary excludes all individual observations.

The deterministic tests exercise each failure independently. A seven-sample clip was rejected
before inference. Six missing-hand frames closed a ten-sample clip without adding observations.
A 100 ms gap preserved recording while 100.001 ms reset it. Two closely spaced signs finalized
at frames 12 and 29 with identical classifier inputs in both modes. Delaying the second reply
beyond the presentation deadline suppressed it in both. Use the
[attempt review](../apps/demo/README.md#review-a-missed-or-incorrect-gesture) to look for these
patterns in a new guided session. An old aggregate summary cannot recover the underlying frames.

## Run the browser benchmark

From `apps/demo`, install the [demo prerequisites](../apps/demo/README.md) and provide an original desktop export and the hand tracking file. Stop unrelated jobs before collecting a baseline. The runner starts and closes its own temporary loopback server. It uses a simulated camera and never requests access to a physical webcam.

```sh
npm run --silent benchmark:reference -- --pairs=1 --seconds=3
npm run --silent benchmark:reference
```

The first command checks setup. The second runs three cold/warm pairs with at least 60 seconds of input per pass. Each cold pass creates a fresh browser context. Its warm partner opens a new page in the same context. Each pass downloads and verifies the selected desktop model once. Add `--model=desktop-tcn` or `--model=desktop-lstm` to select a different checkpoint. The [comparison runner](../apps/demo/benchmark/TRACKING.md) rotates the model order. HTTP caching is disabled during request inspection. The page goes offline after worker startup. Run types stay separate in the JSON printed to standard output.

| Workload | What it measures | Limits |
| --- | --- | --- |
| `generated` | The real camera pipeline and MediaPipe workers with 640 × 480 synthetic video at 30 FPS | There is no signer. Expect processed frames with no hands, and empty gesture latency samples. |
| `approved` | Add `--video="<approved-local-file.y4m>"` after the npm argument separator for a second set of passes using local 640 × 480, 30 FPS Y4M video | Supply approved material only. Playback may loop. Detector boundaries are estimates. Human labels are needed to measure misses and accuracy. |
| `synthetic` | A separate ONNX worker classifies the pinned movement after five warmups. All 50 replies must match the original label and score for the selected model. | Worker timings exclude the camera, tracking, detector and UI. |

### Read a timing report

Within each pass, durations use milliseconds. Each distribution has a sample count, median, nearest-rank p95 and maximum. Empty distributions have null times. The report also summarizes startup across cold and warm passes separately. Three starts give a coarse p95 equal to the slowest start.

- **Startup** runs from browser navigation through both workers becoming ready, including the automated camera click. `permission` separately measures the video acquisition request.
- **Frames** uses the time between worker readiness and the drain request for processed FPS. The source count spans the first to last observed callback in this interval. `source` uses the browser's presented-frame counter. It cannot see losses inside the camera. Missing counter information makes the source total and loss percentage unknown. For a completed pass, reconcile the source count with missing callbacks plus processed, replaced, rejected, capture-failed, classification-time, canceled and failed-worker frames. Invalid or hand-free detections are included in processed frames. Unusable is a subset of processed.
- **Processing** uses the page's monotonic clock. `capture` ends when the bitmap is ready. `queue` ends on actual dispatch. `landmark` ends on receipt of the worker reply and includes message transport. `worker` is the worker's separate processing duration. `detector` covers projection and event detection. `inference` measures the complete request/reply interval.
- **Gaps** compare source media times for consecutive processed frames, rounded to the same integer microseconds as the detector. `largeGaps` counts gaps over 100 ms. `longTasks.overlappingGaps` counts those with a main-thread task of at least 50 ms overlapping their callback interval. Overlap does not establish cause. Unsupported task measurement returns null.
- **Presentation** anchors the first observed media timestamp to the first callback. `settling` spans the last detected gesture frame through event finalization, including tracking delay. The second animation callback after React commits provides a presentation estimate. Compare `detectedEndToPresentation` with `finalizationToPresentation` to separate earlier delays. Neither directly measures physical display time or a human-annotated gesture end. Compare the finalized, requested, replied and presented counts so missing results stay visible.

Only the benchmark build enables the full timing recorder. The guided test counts events in memory on its own page. Frame sequence numbers, media timestamps and request numbers exist in memory for correlation. A pass stops admitting frames, waits up to five seconds for outstanding work, stops the camera and waits for worker shutdown. The late count covers ignored stale replies observed through termination. Rapid restarts need a separate stress test. Only aggregate fields leave the page. Invalid timelines, interrupted passes, timeouts and sample overflow fail the run. Keep raw timing traces, local paths, recordings and landmarks out of reports. The deterministic tests in `src/performance/` exercise a known delayed timeline without a camera or private model.

## Proposed release budgets

Use a pinned reference device, browser and production build. Test the same 640 × 480, native 30 FPS workload first with the generated camera, then with approved hand-containing video. Use one hand on CPU and one desktop model at a time. The [desktop limits](../apps/demo/benchmark/qualification.v2.json) preserve the earlier 95% throughput and 1.5-frame gap targets at the new cadence. Keep [historical 20 FPS reports](QUALIFICATION.md#historical-reference-scorecard-at-20-fps) separate. Record failures before changing any target.

| Measurement | Target |
| --- | --- |
| Navigation until both workers are ready, with simulated permission granted | Cold ≤3 s, warm ≤1.5 s |
| Warm completed landmark frames per second | ≥28.5 |
| Warm source frames lost before detection | ≤5% |
| Gap between consecutive processed input timestamps | p95 ≤50 ms, investigate every gap >100 ms |
| Event finalization to visible result | p95 ≤100 ms |
| Annotated gesture end to visible result, including settling | p95 ≤450 ms |
| Late results from stopped sessions or duplicate submissions | Zero |

## Desktop timing with the guided test available

The [30 FPS scorecard](benchmarks/device-v2.json) is on **hold**. On Windows, headless
Chromium 151.0.7922.34 ran three 60-second cold and warm pairs with Node.js 24.20.0,
Dense + Attention #459, CPU hand tracking and a generated 640 x 480 paced canvas without a
person. The benchmark runs the ordinary single-model demo. The guided screen has its own
comparison timing. Use `npm run --silent benchmark:reference -- --model=desktop-dense` from
`apps/demo` to reproduce the workload. Other development activity was not controlled.

| Pass | Ready ms | Processed / source | FPS | Loss | Worker p95 ms | Gap p95 ms | Max gap ms | Gaps >100 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 cold | 599.0 | 1711 / 1800 | 28.51 | 4.94% | 54.2 | 59.7 | 100.6 | 1 |
| 1 warm | 389.8 | 1782 / 1801 | 29.70 | 1.05% | 35.7 | 34.8 | 76.8 | 0 |
| 2 cold | 348.3 | 1761 / 1801 | 29.35 | 2.22% | 41.1 | 34.8 | 68.8 | 0 |
| 2 warm | 333.9 | 1739 / 1801 | 28.97 | 3.44% | 39.2 | 35.0 | 71.8 | 0 |
| 3 cold | 413.0 | 1799 / 1801 | 29.98 | 0.11% | 33.6 | 34.6 | 66.9 | 0 |
| 3 warm | 401.6 | 1799 / 1800 | 29.98 | 0.06% | 29.1 | 34.7 | 67.3 | 0 |

The tracker processed 10,591 of 10,804 frames. All 213 losses were pending-frame replacements.
All warm passes met the throughput, loss and gap targets. The first cold pass exceeded the
50 ms p95 gap target. Between seconds 30 and 35 it processed 87 of 150 frames (17.4 FPS).
Hand tracking alone took 66.5 ms at p95. No main-thread long task overlapped the 100.623 ms
gap. A gap that long during a real sign would reset the detector. The second warm pass also
slowed to 21.8 FPS for five seconds. These measurements locate the delayed stage but do not
establish the cause or how often a person would lose a gesture.

After the other test jobs stopped, a separate 60-second cold and warm pair on the same build
processed 1,797 of 1,801 frames cold (29.94 FPS, 0.22% loss) and 1,797 of 1,800 warm
(29.95 FPS, 0.17% loss). The p95 gaps were 34.6 and 34.7 ms. Neither pass had a gap over
100 ms. One repeat cannot attribute the first slowdown to background work. Keep the first
series in the scorecard and test real signs under controlled load before changing the detector.

The first series' separate synthetic worker test passed 50 predictions with median 0.4 ms and p95 0.6 ms.
There were no prohibited requests. Visible browser tests, device and fallback review, approved
signing video and paired annotated measurements are still needed for qualification.

## Local diagnostic run for [#13](https://github.com/peterbucci/signlab-platform/issues/13)

The earlier SignLab runner used three cold/warm pairs on one Windows environment with Chromium 151.0.7922.34 and Node.js v24.20.0. Each pass used at least one minute of generated 640 × 480 video at 20 FPS. The environment was not controlled for background activity, power or thermal state. Times are in milliseconds. Treat this as development evidence only.

| Pass | Ready | Processed / source | FPS | Lost | Worker p95 | Queue p95 | Gap median | Gap p95 | Worst gap | Gaps >100 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 cold | 1156.2 | 586 / 1201 | 9.76 | 51.21% | 110.8 | 48.4 | 95.2 | 141.2 | 360.1 | 287 |
| 1 warm | 1052.2 | 593 / 1200 | 9.88 | 50.58% | 115.6 | 51.0 | 94.7 | 155.2 | 356.2 | 260 |
| 2 cold | 1005.5 | 567 / 1201 | 9.44 | 52.79% | 121.5 | 50.5 | 107.1 | 155.1 | 404.3 | 297 |
| 2 warm | 1029.6 | 859 / 1200 | 14.31 | 28.42% | 112.0 | 44.4 | 48.1 | 139.1 | 346.6 | 150 |
| 3 cold | 502.9 | 1199 / 1200 | 19.98 | 0.08% | 37.2 | 0.4 | 47.0 | 62.7 | 93.5 | 0 |
| 3 warm | 442.5 | 1199 / 1200 | 19.98 | 0.08% | 37.6 | 0.1 | 46.9 | 62.6 | 94.1 | 0 |

Startup p95 was 1,156.2 ms cold and 1,052.2 ms warm. Two of the three warm passes missed the throughput, loss and gap targets. All observed losses were replacements in the landmark queue. The first warm pass spent 115.6 ms at p95 in the tracking worker against a 50 ms input interval. The final warm pass took 37.6 ms at p95. There were no observed main-thread long tasks or prohibited requests. Investigate what changes tracking time between runs before adjusting detector thresholds.

The separate ONNX test returned the expected synthetic **yes** on every trial. Its 50 timed runs had a median of 0.4 ms and p95 of 0.6 ms. The generated camera contained no hands, so there were no gesture presentation samples. No conclusions about accuracy, human-annotated latency or the cause of the original Streamlit slowdown follow from this run.

- Benchmark build `sha256:fd910aa38c43aae5570a2d8a50d3e8f548a67bcb7546a526085e360447642981`
- Model manifest `sha256:a2277b8cd4f7f738080594977e59b9942dc31d456e0d00b365287325c14c2954`

## Measure the entire path

1. Assign each source frame a sequence number and media timestamp. Map media time to the browser's monotonic clock at playback start. Record callback, capture, landmark completion, detector transition, inference request and reply, and result presentation times. Measure the first animation frame after the UI commits and a paint opportunity passes. Label this a presentation estimate. Report camera permission wait separately.
2. Count missing callbacks, capture failures, replaced pending frames, frames discarded during classification and worker failures separately. Reconcile against source frames in the measured interval after draining the queue. A completed frame with no hand still counts as processed. Never infer zero losses from an unavailable counter.
3. Retain one in-flight landmark frame and one replaceable pending frame. Close discarded bitmaps. Preserve capture timestamps through stalls. Update results immediately and limit React diagnostics to four updates per second. Keep model execution in dedicated workers. Track main-thread tasks ≥50 ms and correlate them with gaps.
4. Run three cold and warm pairs per device with at least 60 seconds of steady input per pass. Reset browser and model caches before cold runs. Repeat while a training job runs and the dashboard refreshes. Report per-run counts, median, nearest-rank p95 and worst gaps. Repeat on a lower-powered device and document supported modes.

## Verify detection under load

Replay the same approved continuous sessions at real speed with the same bundle and detector settings. Include short, closely spaced and slow gestures, missing hands, idle time and unrelated movement. Collect at least 100 annotated events across all five prompts and 30 minutes of negative footage for the initial comparison. Use separate development sessions for tuning. Keep the final evaluation sealed.

Follow the [upstream scorer](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/src/signlab/continuous_replay.py) and [matching configuration](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/configs/evaluation/constructed-continuous-replay-v1.json). Process annotations chronologically. Match each to the unused accepted prediction with highest temporal intersection over union of at least 0.20. Break ties by earliest start, then decision ID. Score labels after matching. Report missed events, wrong labels, duplicates, other movements, abstentions, per-prompt recall and false activations per hour. Report signed end-to-presentation times for matched events alongside the missed count.

Under normal operation and concurrent training, require ≥99% of reference events to retain their label and both boundaries within one source frame. Require no additional misses, duplicates or false activations against the same unloaded reference. Compare both runs against human annotations. Agreement alone cannot establish accuracy. Freeze absolute quality floors and rejection thresholds on independent validation data before public promotion.

Inject 50, 100, 150 and 250 ms stalls during onset, motion and settling. Beyond supported limits, show degraded tracking, recover cleanly and suppress stale results. Require no invented detections. Verify that stopping releases camera tracks, pending images and workers.

## Release evidence

Run deterministic replay, worker lifecycle, offline operation after asset loading, parity and [asset budgets](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/apps/web/benchmark/budgets.v1.json) in CI. Gate timing on the reference hardware. Publish aggregate measurements, build and bundle hashes, browser versions and limitations only. Missing hand-containing evidence or unresolved distribution rights block public model promotion. Retain the previous verified bundle for rollback.

## Stage investigation (#41)

The [aggregate baseline](benchmarks/stages-v1.json) covers six independent cold/warm pairs.
The following historical commands used the previous SignLab build. They alternated three times
with 60 seconds per pass. The last two commands were short controls.

```sh
npm run --silent benchmark:reference -- --pairs=1 --canvas
npm run --silent benchmark:reference -- --pairs=1 --canvas --visible
npm run --silent benchmark:reference -- --pairs=1 --canvas --no-stages --seconds=12
npm run --silent benchmark:reference -- --pairs=1 --canvas --visible --no-stages --seconds=12
```

Both modes use the same Chromium channel and CPU tracking configuration. A generated
640 × 480 canvas requests 20 FPS with no signer. The source clock measures actual delivery.
It differs from the earlier Chromium fake camera. One additional fake-camera warm pass
processed 1,199 of 1,200 frames with worker p95 37.8 ms and gap p95 62.6 ms. Five other
attempts were interrupted. A track ended while the page was visible. The cause remains
unknown. Exclude those attempts from the canvas series.

| Across the twelve full passes | Observed range |
| --- | ---: |
| Processed frames/s | 17.65–18.16 |
| Loss (%) | 0.09–0.19 |
| Worker p95 (ms) | 36.30–38.90 |
| Hand p95 (ms) | 23.60–24.50 |
| Pose p95 (ms) | 12.90–16.30 |
| Transport estimate p95 (ms) | 0.40–0.40 |
| Processed media gap p95 (ms) | 93.24–93.87 |

All replacements and all nine gaps above 100 ms fell in the first five seconds.
All losses were replacements. Even with few replacements the source delivered too few
frames to meet the throughput and gap targets. Across complete five-second windows,
worker medians ranged from 33.90–38.70 ms. This did not reproduce the earlier sustained
threefold change. The worst worker calls lasted 141.80–158.60 ms. Inspect startup separately
from steady tracking. Hand and pose dominate the measured work. Individual percentiles
are not additive. Transport is the nonnegative per-frame difference between landmark
round trip and measured processing time, including scheduling.

Each callback owns its downstream samples in the window starting at or after readiness.
A gap belongs to the later frame. The runner checks partial windows and reconciles totals
before emitting summaries. Only benchmark builds can enable the stage timers. Median
warm worker time with timers versus the short control was 34.5 vs 34.4 ms headless and
34.8 vs 35.2 ms visible. This rough estimate cannot isolate overhead from system variation.

The machine used Balanced power with uncontrolled background activity. OS CPU load was
sampled every five seconds. Thermal state and actual acceleration were unavailable.
Repeat with a fixed-rate source on the same hardware under controlled idle and sustained
load, then with approved signing sessions. Keep the live frame rate, resolution and
thresholds fixed. There were no finalized events or sign latency samples here.

See the [private session checks](EVALUATION.md) for consent, coverage, label validation and outstanding data needs.

## Hand-only trial (#43)

This command records a previous experiment. Its flags were retired with the SignLab models.

```sh
node benchmark/compare.mjs --contrast=pose --canvas --pairs=2 --seconds=5
```

Headless Chromium 151.0.7922.34 on the Windows laptop described in the stage baseline.
Each row is a short diagnostic pass. Round two reversed the order. The input was a generated
canvas without hands. Worker, startup and gap times are in milliseconds. Missing callbacks and
replacements are counted against the delivered source. These short passes include startup effects.

| Round | Requested | Pass | Startup | Worker p95 | FPS | Processed / source | Replaced | Missing | Loss (%) | Gap p95 | Gaps >100 ms |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | hands-and-pose | cold | 735.10 | 36.20 | 17.73 | 89 / 90 | 1 | 0 | 1.11 | 93.56 | 1 |
| 1 | hands-and-pose | warm | 442.60 | 36.50 | 17.94 | 90 / 92 | 2 | 0 | 2.17 | 93.65 | 1 |
| 1 | hands | cold | 679.40 | 24.30 | 17.74 | 89 / 89 | 0 | 0 | 0.00 | 93.30 | 0 |
| 1 | hands | warm | 360.40 | 25.00 | 17.77 | 89 / 89 | 0 | 0 | 0.00 | 93.63 | 0 |
| 2 | hands | cold | 629.70 | 25.50 | 17.13 | 86 / 86 | 0 | 0 | 0.00 | 93.79 | 0 |
| 2 | hands | warm | 359.10 | 25.50 | 17.75 | 89 / 89 | 0 | 0 | 0.00 | 93.85 | 0 |
| 2 | hands-and-pose | cold | 603.90 | 36.50 | 17.75 | 89 / 91 | 2 | 0 | 2.20 | 93.39 | 1 |
| 2 | hands-and-pose | warm | 433.90 | 37.40 | 17.17 | 86 / 87 | 1 | 0 | 1.15 | 94.78 | 0 |

Model `sha256:a2277b8cd4f7f738080594977e59b9942dc31d456e0d00b365287325c14c2954`

- hands build `sha256:64bc33f853b203f9fa30b92a7b8efc81dbc02bba8b94ef5300e8a5e3d2a94b2f`
- hands-and-pose build `sha256:c52e586edc568ab25e6a5480396d604351edd0bc15b2683810e69f12b3a0baa3`

Keep full CPU tracking. Hand-only tracking changes pose availability. Its effect on real signs is unresolved.
No sign latency or class errors could be measured. Repeat on approved sessions before adoption.

## Delegate trial (#44)

This command records a previous experiment. Its flags were retired with the SignLab models.

```sh
node benchmark/compare.mjs --contrast=delegate --canvas --pairs=2 --seconds=5
```

Headless Chromium 151.0.7922.34 on the Windows laptop described in the stage baseline.
Each row is a short diagnostic pass. Round two reversed the order. The input was a generated
canvas without hands. Worker, startup and gap times are in milliseconds. Missing callbacks and
replacements are counted against the delivered source. These short passes include startup effects.

| Round | Requested | Pass | Startup | Worker p95 | FPS | Processed / source | Replaced | Missing | Loss (%) | Gap p95 | Gaps >100 ms |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | CPU | cold | 701.40 | 38.90 | 16.97 | 85 / 87 | 2 | 0 | 2.30 | 94.08 | 1 |
| 1 | CPU | warm | 430.00 | 37.30 | 18.13 | 91 / 92 | 1 | 0 | 1.09 | 93.22 | 0 |
| 1 | GPU | cold | 708.10 | 4532.20 | 2.19 | 11 / 95 | 47 | 37 | 88.42 | 4487.84 | 1 |
| 1 | GPU | warm | 422.70 | 37.00 | 17.19 | 86 / 93 | 7 | 0 | 7.53 | 92.88 | 1 |
| 2 | GPU | cold | 687.30 | 4492.30 | 2.19 | 11 / 87 | 47 | 29 | 87.36 | 4441.99 | 1 |
| 2 | GPU | warm | 435.40 | 35.80 | 17.14 | 86 / 94 | 8 | 0 | 8.51 | 93.48 | 1 |
| 2 | CPU | cold | 688.50 | 36.40 | 17.14 | 86 / 87 | 1 | 0 | 1.15 | 93.71 | 1 |
| 2 | CPU | warm | 421.80 | 36.70 | 17.95 | 90 / 91 | 1 | 0 | 1.10 | 93.88 | 0 |

Model `sha256:a2277b8cd4f7f738080594977e59b9942dc31d456e0d00b365287325c14c2954`

- hands-and-pose build `sha256:48d681d120bb18c1ee50ae5af26a5782d8c0ace7fbac0e010d0fb8b89bef1d7f`

Keep full CPU tracking. GPU requests are unverified even if WebGL initialization succeeds.
No sign latency or class errors could be measured. Repeat on approved sessions before adoption.

Use the [device qualification guide](QUALIFICATION.md) to combine timing and approved replay evidence.

## Live recognition and model comparison

The [detector tests](../apps/demo/src/inference/candidateEvents.test.ts) use a scripted 20 FPS
sweep with the last movement at 400 ms. The live policy finalizes it at 600 ms, compared with
750 ms for the pinned reference policy. This measures the detector's wait after movement.
Camera, processing, classification and presentation delays are separate.

The following development check used the former SignLab TCN, with comparison off and CPU hand and pose tracking. The source was a generated
640 x 480 canvas at 20 FPS without hands. Chromium 151.0.7922.34 and Node.js 24.20.0 ran on Windows.

| Pass | Processed / source | Loss | FPS | Worker p95 | Gap p95 | Largest gap | Gaps over 100 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold | 1197 / 1200 | 0.25% | 19.95 | 49.6 ms | 63.1 ms | 149.4 ms | 2 |
| Warm | 1197 / 1200 | 0.25% | 19.95 | 50.2 ms | 62.7 ms | 155.5 ms | 1 |

Both passes had one large gap in the first five seconds. The other cold gap was 105.1 ms
in the 10 to 15 second window. A gap that long can interrupt a gesture. Neither pass had a worker
failure or a forbidden request. In a separate synthetic TCN worker probe, 50 requests after
five warmups took 0.4 ms median and 0.6 ms p95, excluding transport and display.

Benchmark build `sha256:b502e81ee4f2d63c7c8aee722ee9de8a72878d4268608b64f4b5e59f2e175c45`
preceded minor edits to interface copy. The primary manifest digest was
`sha256:a2277b8cd4f7f738080594977e59b9942dc31d456e0d00b365287325c14c2954`.

Use the [development comparison](../apps/demo/README.md#compare-a-recording-across-installed-models)
on reviewed sessions to assess misses, accuracy and presentation latency. This timing check alone
cannot rank the three classifiers or establish release readiness.

## Single-hand desktop mode for run 459

With the private export installed, run
`node benchmark/runReference.mjs --desktop --paced-canvas --pairs=1 --seconds=60` from
`apps/demo`. This measures the desktop camera path separately from the TCN reference.
The browser checks that it loads #459 and skips the pose model. The source was a generated
640 x 480 canvas without hands at 30 FPS on Windows, using Chromium 151.0.7922.34,
Node.js 24.20.0 and CPU tracking.

| Pass | Processed / source | Loss | FPS | Worker p95 | Gap p95 | Largest gap | Gaps over 100 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Cold | 1799 / 1800 | 0.06% | 29.98 | 23.7 ms | 34.9 ms | 66.9 ms | 0 |
| Warm | 1799 / 1800 | 0.06% | 29.97 | 21.8 ms | 34.9 ms | 66.2 ms | 0 |

Each pass replaced one pending frame. There were no worker failures or forbidden requests.
The benchmark build was `sha256:cdf6c63023fdcdd6249b0de2159b7ec75ff2d7319bdd15ace3411748c05cf081`
before a hint text edit. The model digest was
`sha256:4085987b81a0a713446537e62c9aa1fe6c274216f1eb4d21365c6460b6169388`.
A no-hand feed measures the frame loop and detector search cost. It cannot measure the cost of
tracking a signing hand, gesture accuracy or time from sign completion to a visible result.

Separately, 16 synthetic landmark sweeps covered horizontal and vertical motion at 20 and 30 FPS
for 300, 400, 500 and 600 ms. All 16 matched the original Python segment boundaries, float32
input tensors and highest-ranked labels from the original weights. The largest absolute score
difference against the Python weight calculation was below 0.00000027. The
[local browser test](../apps/demo/browser/local.mjs) feeds the original sweep coordinates through
the live detector with 30 FPS timestamps and verifies the visible label and score. These tests start
from landmarks. They cannot establish agreement between the two camera trackers.

## Comparing the original desktop checkpoints

A short development check ran `node benchmark/compare.mjs --pairs=1 --seconds=10` on Windows
with Chromium 151.0.7922.34 and Node.js 24.20.0. Each classifier ran by itself on the same build
(`sha256:6854a11cee56b0c8ce56453a79fc4d3571e49d35d5eb5ec74385dba4519737dd`).
No pass had a worker failure, a gap over 100 ms or a forbidden request.

| Original checkpoint | Cold FPS | Warm FPS | Synthetic worker median | Synthetic worker p95 |
| --- | ---: | ---: | ---: | ---: |
| Dense + Attention #459 | 29.87 | 29.97 | 0.4 ms | 0.5 ms |
| TCN #439 | 29.94 | 29.88 | 0.6 ms | 0.7 ms |
| LSTM #417 | 29.88 | 29.96 | 0.7 ms | 0.8 ms |

The build above preceded a camera guide text update. The generated 640 x 480 camera contained
no hands. The separate ONNX worker test used a
300 ms landmark sweep, five warmups and 50 timed calls per checkpoint. Each call checked
the label and score. Worker times cover preprocessing, inference and the decision, excluding
camera capture, tracking, waiting for the gesture to settle and rendering.
This short run cannot establish sustained performance or live accuracy.

For each checkpoint, the ONNX export independently reproduced all 310 stored classifications
(186 training, 62 validation and 62 reused test examples). The largest absolute difference in
class scores was below 0.0000006. These checks use the saved model inputs and measure
conversion fidelity. See the [historical feedback](records/migration.md#what-is-available-immediately)
for the separate results on labeled desktop attempts.
