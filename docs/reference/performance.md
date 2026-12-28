# Browser performance and gesture detection

An additional missed gesture under normal load blocks release. Recognition must keep working when the
API is unavailable or training is busy. Camera frames, landmarks and predictions stay on the device.

To collect a report, [measure browser performance](../how-to/benchmark-the-browser.md). Past results are
in the [performance history](https://github.com/peterbucci/signlab-research/blob/main/records/performance-history.md).

## Workloads

| Workload | What it measures | Limits |
| --- | --- | --- |
| `generated` | The real camera pipeline with 640 × 480 synthetic video at 30 FPS | No signer, so no hands and no gesture times |
| `approved` | The same pipeline with an approved local 640 × 480, 30 FPS Y4M file | Playback may loop. Accuracy needs human labels. |
| `synthetic` | The classifier alone. All 50 replies must match the stored label and score. | Excludes the camera, tracking, detector and page |

## Read a timing report

Durations are in milliseconds. Each group reports a count, median, nearest-rank p95 and maximum. An
empty group has null times.

| Field | Meaning |
| --- | --- |
| Startup | From navigation until both workers are ready. `permission` times the camera request separately. |
| Frames | Processed FPS between readiness and the end of the pass. Every source frame should be accounted for as processed, replaced, rejected, failed, canceled or missing. Without a browser frame counter, the loss is unknown, not zero. Losses inside the camera are never visible. |
| Processing | `capture` ends when the image is ready, `queue` when it is sent and `landmark` when the reply arrives. `worker` is time inside the worker. `detector` covers event detection. `inference` covers the whole classification request. |
| Gaps | Time between consecutive processed frames. `largeGaps` counts gaps over 100 ms. `longTasks.overlappingGaps` counts those that overlap a page task of at least 50 ms, which does not prove the cause. |
| Presentation | `settling` runs from the last gesture frame to the final event. `detectedEndToPresentation` and `finalizationToPresentation` estimate when the result appeared. Neither measures the physical display or a human-marked end. |

An invalid timeline, interrupted pass, timeout or sample overflow fails the run. Only totals leave the
page. Only the benchmark build records full timing.

## Proposed release budgets

Use a reference device, browser and production build, one hand on CPU and one desktop model at a time.
The [thresholds file](../../apps/demo/benchmark/qualification.v2.json) holds the exact limits. Keep
[older 20 FPS reports](https://github.com/peterbucci/signlab-research/blob/main/records/performance-history.md#historical-reference-scorecard-at-20-fps)
separate. Record failures before changing any target.

| Measurement | Target |
| --- | --- |
| Navigation until both workers are ready, with simulated permission granted | Cold ≤3 s, warm ≤1.5 s |
| Warm completed landmark frames per second | ≥28.5 |
| Warm source frames lost before detection | ≤5% |
| Gap between consecutive processed input timestamps | p95 ≤50 ms, investigate every gap >100 ms |
| Event finalization to visible result | p95 ≤100 ms |
| Annotated gesture end to visible result, including settling | p95 ≤450 ms |
| Late results from stopped sessions or duplicate submissions | Zero |

Run three cold and warm pairs of at least 60 seconds per device. Repeat while a training job runs and
the dashboard refreshes, and on a slower device.

## Verify detection under load

Replay the same approved sessions at real speed with the same model and settings. Include fast, slow
and closely spaced signs, missing hands, idle time and unrelated movement. Collect at least 100
annotated signs across all five prompts and 30 minutes of footage without them. Tune on separate
development sessions and keep the final evaluation sealed.

**Matching.** Take annotations in time order. Match each to the unused prediction with the highest
temporal overlap (intersection over union) of at least 0.20. Break ties by earliest start, then
decision ID. Compare labels after matching. This follows the
[original scorer](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/src/signlab/continuous_replay.py)
and its [configuration](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/configs/evaluation/constructed-continuous-replay-v1.json).
Report misses, wrong labels, duplicates, other movements, abstentions, recall per prompt, false
activations per hour and time from the annotated end to the result.

**Requirements.** Normally and during training, at least 99% of the unloaded run's events keep their
label and both boundaries within one source frame. No extra misses, duplicates or false activations are
allowed. Compare both runs with human annotations, because agreement alone does not show accuracy.
Freeze accuracy floors on independent validation data before any public release.

**Stalls.** Inject delays of 50, 100, 150 and 250 ms during onset, motion and settling. Past the
supported limit, show degraded tracking, recover cleanly and drop stale results. Never invent a
detection. Stopping must release the camera, pending images and workers.

## Release evidence

Run replay, worker lifecycle, offline, parity and
[asset size](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/apps/web/benchmark/budgets.v1.json)
checks in CI, and timing on the reference device. Publish only totals, hashes, browser versions and
limitations. Keep raw timing traces, local paths, recordings and landmarks out of reports. Missing real
signing evidence or unresolved distribution rights block a public model. Keep the previous verified
bundle for rollback.
