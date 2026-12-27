# Browser performance and gesture detection

An additional missed gesture under normal load blocks release. The browser must keep recognizing gestures when the experiment API is unavailable or training is busy. Camera frames, landmarks and predictions stay on the device. Model downloads finish before recognition starts.

This page defines the benchmark's workloads, the fields in a report and the proposed release
budgets. To collect a report, [run the browser benchmark](../how-to/benchmark-the-browser.md).
For past measurements, see the [performance history](https://github.com/peterbucci/signlab-research/blob/main/records/performance-history.md).

## Workloads

| Workload | What it measures | Limits |
| --- | --- | --- |
| `generated` | The real camera pipeline and MediaPipe workers with 640 × 480 synthetic video at 30 FPS | There is no signer. Expect processed frames with no hands, and empty gesture latency samples. |
| `approved` | Add `--video="<approved-local-file.y4m>"` after the npm argument separator for a second set of passes using local 640 × 480, 30 FPS Y4M video | Supply approved material only. Playback may loop. Detector boundaries are estimates. Human labels are needed to measure misses and accuracy. |
| `synthetic` | A separate ONNX worker classifies the pinned movement after five warmups. All 50 replies must match the original label and score for the selected model. | Worker timings exclude the camera, tracking, detector and UI. |

## Read a timing report

Within each pass, durations use milliseconds. Each distribution has a sample count, median, nearest-rank p95 and maximum. Empty distributions have null times. The report also summarizes startup across cold and warm passes separately. Three starts give a coarse p95 equal to the slowest start.

- **Startup** runs from browser navigation through both workers becoming ready, including the automated camera click. `permission` separately measures the video acquisition request.
- **Frames** uses the time between worker readiness and the drain request for processed FPS. The source count spans the first to last observed callback in this interval. `source` uses the browser's presented-frame counter. It cannot see losses inside the camera. Missing counter information makes the source total and loss percentage unknown. For a completed pass, reconcile the source count with missing callbacks plus processed, replaced, rejected, capture-failed, classification-time, canceled and failed-worker frames. Invalid or hand-free detections are included in processed frames. Unusable is a subset of processed.
- **Processing** uses the page's monotonic clock. `capture` ends when the bitmap is ready. `queue` ends on actual dispatch. `landmark` ends on receipt of the worker reply and includes message transport. `worker` is the worker's separate processing duration. `detector` covers projection and event detection. `inference` measures the complete request/reply interval.
- **Gaps** compare source media times for consecutive processed frames, rounded to the same integer microseconds as the detector. `largeGaps` counts gaps over 100 ms. `longTasks.overlappingGaps` counts those with a main-thread task of at least 50 ms overlapping their callback interval. Overlap does not establish cause. Unsupported task measurement returns null.
- **Presentation** anchors the first observed media timestamp to the first callback. `settling` spans the last detected gesture frame through event finalization, including tracking delay. The second animation callback after React commits provides a presentation estimate. Compare `detectedEndToPresentation` with `finalizationToPresentation` to separate earlier delays. Neither directly measures physical display time or a human-annotated gesture end. Compare the finalized, requested, replied and presented counts so missing results stay visible.

Only the benchmark build enables the full timing recorder. The guided test counts events in memory on its own page. Frame sequence numbers, media timestamps and request numbers exist in memory for correlation. A pass stops admitting frames, waits up to five seconds for outstanding work, stops the camera and waits for worker shutdown. The late count covers ignored stale replies observed through termination. Rapid restarts need a separate stress test. Only aggregate fields leave the page. Invalid timelines, interrupted passes, timeouts and sample overflow fail the run. Keep raw timing traces, local paths, recordings and landmarks out of reports. The deterministic tests in `src/performance/` exercise a known delayed timeline without a camera or private model.

## Proposed release budgets

Use a pinned reference device, browser and production build. Test the same 640 × 480, native 30 FPS workload first with the generated camera, then with approved hand-containing video. Use one hand on CPU and one desktop model at a time. The [desktop limits](../../apps/demo/benchmark/qualification.v2.json) preserve the earlier 95% throughput and 1.5-frame gap targets at the new cadence. Keep [historical 20 FPS reports](https://github.com/peterbucci/signlab-research/blob/main/records/performance-history.md#historical-reference-scorecard-at-20-fps) separate. Record failures before changing any target.

| Measurement | Target |
| --- | --- |
| Navigation until both workers are ready, with simulated permission granted | Cold ≤3 s, warm ≤1.5 s |
| Warm completed landmark frames per second | ≥28.5 |
| Warm source frames lost before detection | ≤5% |
| Gap between consecutive processed input timestamps | p95 ≤50 ms, investigate every gap >100 ms |
| Event finalization to visible result | p95 ≤100 ms |
| Annotated gesture end to visible result, including settling | p95 ≤450 ms |
| Late results from stopped sessions or duplicate submissions | Zero |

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
