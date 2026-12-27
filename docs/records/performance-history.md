# Performance history

Past timing runs and tracking trials, kept as development evidence. None of them qualifies a device.
Current workloads and budgets are in the [performance reference](../reference/performance.md).
Commands marked as historical no longer run.

## Current desktop models at 30 FPS

### Desktop timing with the guided test available

The [30 FPS scorecard](../benchmarks/device-v2.json) is on **hold**. On Windows, headless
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

### Guided scoring and classifier parity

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
[attempt review](../how-to/test-recognition-accuracy.md#review-a-missed-or-incorrect-gesture) to look for these
patterns in a new guided session. An old aggregate summary cannot recover the underlying frames.

### Single-hand desktop mode for run 459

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
[local browser test](../../apps/demo/browser/local.mjs) feeds the original sweep coordinates through
the live detector with 30 FPS timestamps and verifies the visible label and score. These tests start
from landmarks. They cannot establish agreement between the two camera trackers.

### Comparing the original desktop checkpoints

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
conversion fidelity. See the [historical feedback](migration.md#what-is-available-immediately)
for the separate results on labeled desktop attempts.

## Earlier SignLab models at 20 FPS

### Historical reference scorecard at 20 FPS

The [Windows reference laptop](../benchmarks/device-v1.json) remains on **hold**. This
is a generated, no-person control. No signed decisions, annotated presentation times,
real-sign error rates or slower-device comparisons are available. The selected fallback
requests a retry on unsafe overlap. This scorecard refers to the historical two-hand TCN
and pose pipeline. Archived `signlab-browser-reference/3` reports retain their
[original thresholds](../../apps/demo/benchmark/qualification.v1.json), evidence format
`signlab-device-evidence/1` and scorecard format `signlab-device-scorecard/1`.

The original canvas changed color every 50 ms and let the browser sample it at 20 Hz.
That generated about 18 FPS in the stage study. The paced control additionally requests
one frame per draw. It keeps the same canvas dimensions, requested rate and callback
measurement. The runner checks the actual stream settings. This changes the generated
source only. Keep these series separate. Neither is a physical webcam test.

To inspect a historical reference report from `apps/demo`, run
`node benchmark/qualify.mjs "<archived-report.json>"`. The command intentionally returns
a hold without a separate evidence record. Store output outside the checkout.

The machine used Balanced power with ordinary background activity and no thermal telemetry.
This series exercised the actual MediaPipe workers with no signer. The driver and classifier
check ran separately. Times below are milliseconds.

| Pass | Startup | Processed / source | FPS | Loss | Worker p95 | Gap p95 | Gaps >100 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 cold | 800.9 | 1198 / 1200 | 19.96 | 0.17% | 37.2 | 62.7 | 1 |
| 1 warm | 474.5 | 1200 / 1201 | 19.99 | 0.08% | 37.6 | 62.7 | 0 |
| 2 cold | 505.4 | 1200 / 1201 | 19.99 | 0.08% | 37.1 | 62.8 | 0 |
| 2 warm | 478.5 | 1199 / 1200 | 19.98 | 0.08% | 39.0 | 62.7 | 0 |
| 3 cold | 558.0 | 1198 / 1200 | 19.96 | 0.17% | 38.2 | 62.6 | 1 |
| 3 warm | 483.6 | 1199 / 1200 | 19.98 | 0.08% | 38.2 | 62.7 | 0 |

All three warm passes met the generated-input budgets. Across six minutes, the
pipeline processed 7,194 of 7,202 source frames. All eight losses were pending-frame
replacements. There were no missing callbacks, observed long main-thread tasks or
prohibited requests.

Both gaps above 100 ms occurred in the first five seconds of cold starts. Pair one
had a 139.7 ms gap, two replacements and a maximum worker time of 153.2 ms in that
window. Pair three had a 152.3 ms gap, two replacements and a maximum worker time
of 170.1 ms. Neither overlapped a long task. The windows are consistent with startup
work in the tracker. They cannot identify which call caused a particular gap.

The improved source cadence makes the generated timing result sensitive to the
capture method. It does not establish a live webcam speedup. Repeat on a physical
camera and a slower device, and separately score approved signing sessions before
claiming support.

### Live recognition and model comparison

The [detector tests](../../apps/demo/src/inference/candidateEvents.test.ts) use a scripted 20 FPS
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

Use the [development comparison](../how-to/replay-saved-gestures.md#compare-installed-models)
on reviewed sessions to assess misses, accuracy and presentation latency. This timing check alone
cannot rank the three classifiers or establish release readiness.

### Scripted delays and stalls

The synthetic replay tests for [#16](https://github.com/peterbucci/signlab-platform/issues/16)
retain both signs with identical boundaries during a 380 ms classification. At 520 ms the first
decision expires, a retry appears and the second sign remains intact. Simulated 150 and 250 ms
stalls during onset, motion or settling each cost one sign and prompt a retry. These results
describe the scripted workload only. Real signing still needs annotated evaluation.

The [#15](https://github.com/peterbucci/signlab-platform/issues/15) baseline exposed two failures. A
380 ms classification of the first sign discarded one outstanding landmark reply and seven new
frames. The session missed the second sign. A 150 ms stall at onset produced a late unmatched
prediction. The tests also exercise seeded jitter, occlusion, dropped frames, the 100 and 101 ms gap
boundary and stalls at onset, during motion and while settling.

### Hand-only trial (#43)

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

### Delegate trial (#44)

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

Use the [device qualification guide](../how-to/qualify-a-device.md) to combine timing and approved replay evidence.

### Stage investigation (#41)

The [aggregate baseline](../benchmarks/stages-v1.json) covers six independent cold/warm pairs.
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

See the [private session checks](../how-to/record-and-annotate-sessions.md) for consent, coverage, label validation and outstanding data needs.

### Local diagnostic run for [#13](https://github.com/peterbucci/signlab-platform/issues/13)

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

### First SignLab reference run

The [SignLab reference run](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/reports/browser-reference-v1.md) used Chromium on one Windows laptop with a generated 640 × 480, 20 FPS camera containing no person. Cold startup took 2.33 seconds with 11.6% frame drops. Warm startup took 0.98 seconds with no observed drops. Synthetic event inference took 0.9 ms at the warm 95th percentile. That timer covered preprocessing, ONNX and the decision policy. It excluded capture, landmark extraction, segmentation, worker transfers and rendering.

The earlier [detector configuration](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/configs/evaluation/candidate-event-detector-v1.json) allows a 100 ms gap and two unusable frames. Exceeding either limit can interrupt a gesture. Settling takes 200 ms before a normal event is finalized. A fast classifier alone cannot protect detection.

## Initial Windows limitations

The Windows development environment could not launch the Playwright Firefox build
before loading the app. A registry access error preceded the process exit. Playwright
WebKit 26.5 on the same machine lacked `navigator.mediaDevices`, canvas `captureStream`
and video frame callbacks on secure loopback. Neither environment yielded a completed
camera check. Repeat on a suitable native test host before making a browser support claim.
