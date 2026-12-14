# Browser and device qualification

One scorecard covers a single device, browser, build and configuration. A `review` result
means the measured conditions met the [proposed budgets](PERFORMANCE.md). A reviewer still
needs to assess support, absolute recognition quality and the limits of the evidence.
A `hold` result lists the failed or missing checks. Neither result authorizes model release.

## Current desktop models at 30 FPS

The [current benchmark](PERFORMANCE.md#run-the-browser-benchmark) emits
`signlab-browser-desktop/2`. Grade each of `desktop-dense`, `desktop-tcn` and `desktop-lstm`
separately. The grader checks the selected ID and ONNX hash against the reviewed catalog,
requires one hand and the CPU delegate, and emits `signlab-device-scorecard/2`.
The guided accuracy test is useful for finding missed or confused signs. Its prompts have
no independent human-reviewed boundaries, so its results cannot qualify a device.

The [first desktop card](benchmarks/device-v2.json) covers the default Dense model on a
generated 30 FPS camera. It stays on **hold**. One cold pass missed the p95 frame-gap
limit. The [timing report](PERFORMANCE.md#desktop-timing-with-the-guided-test-available)
records a separate repeat and the gaps in the evidence.

The [proposed desktop thresholds](../apps/demo/benchmark/qualification.v2.json) retain
the same 95% throughput target and 1.5-frame gap budget at the new rate. Each warm pass
must process at least 28.5 FPS with at most 5% loss. Every pass must keep the p95 gap at
or below 50 ms. Investigate gaps over 100 ms, where the desktop detector resets.
Startup remains limited to 3 seconds cold and 1.5 seconds warm. Keep p95 time to visible
results within 100 ms of finalization and 450 ms of an independently annotated sign end.

## Historical reference scorecard at 20 FPS

The [Windows reference laptop](benchmarks/device-v1.json) remains on **hold**. This
is a generated, no-person control. No signed decisions, annotated presentation times,
real-sign error rates or slower-device comparisons are available. The selected fallback
requests a retry on unsafe overlap. This scorecard refers to the historical two-hand TCN
and pose pipeline. Archived `signlab-browser-reference/3` reports retain their
[original thresholds](../apps/demo/benchmark/qualification.v1.json), evidence format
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

## Probe each browser

Use the [local prerequisites](../apps/demo/README.md) and verified private bundle. On the
reference laptop and a separate slower device, run the following from `apps/demo`.

```sh
npx playwright install chromium firefox webkit
npm run test:local -- --canvas=chromium
npm run test:local -- --canvas=firefox
npm run test:local -- --canvas=webkit
```

These headless probes replace the camera with a generated canvas and request no device
permission. They exercise tamper rejection, live worker startup, offline synthetic ONNX
decisions, model comparison and cleanup. Record each browser
version, failing step and observed fallback. An unsupported canvas or missing browser
leaves a coverage gap. Passing this check says nothing about native camera permission,
sustained throughput or accuracy.

### Initial Windows limitations

The Windows development environment could not launch the Playwright Firefox build
before loading the app. A registry access error preceded the process exit. Playwright
WebKit 26.5 on the same machine lacked `navigator.mediaDevices`, canvas `captureStream`
and video frame callbacks on secure loopback. Neither environment yielded a completed
camera check. Repeat on a suitable native test host before making a browser support claim.

## Measure the selected profile

1. Follow the [session review](EVALUATION.md) before using any recording. Store local reports,
   evidence, private hashes and session material outside the public repository. Use native
   30 FPS recordings. Duplicating frames from 20 FPS changes frame-based gesture boundaries.
2. Record device tier, logical cores, RAM, OS, power mode, browser, selected configuration,
   fallback test and any limitations. Keep machine names and serial numbers private.
3. Run the same 640 × 480, 30 FPS workload on each device. The reference runner supports
   Chromium timing. Firefox and WebKit need equivalent native timing and real-sign evidence
   before qualification. Never substitute results from another engine, device or configuration.
4. From `apps/demo`, pass an approved local recording and save the aggregate report. Use the
   default three cold/warm pairs with at least 60 seconds per pass for both workloads. Score
   all passes. Review every gap over 100 ms, including those outside a detected sign.

```sh
npm run --silent benchmark:reference -- --visible --model=desktop-dense --video="<approved-local.y4m>" > "<report.json>"
node benchmark/qualify.mjs "<report.json>"
node benchmark/qualify.mjs "<report.json>" "<review.private.json>"
```

In Windows PowerShell 5.1, replace the redirection in the first command with
`| Set-Content -Encoding utf8 "<report.json>"` to keep the JSON readable by Node.

The first grading run returns a hold with the report fingerprint and missing checks. The
second adds independent evidence from the reviewer. Exit codes are 0 for review, 1 for hold
and 2 for invalid input. Keep a separate report and review per model. Generated input alone
always leaves the card on hold, even with perfect timing.

## Prepare the private review

Use a JSON object with the fields below. The reviewer must verify every assertion against
local records. These fields do not confer consent or authenticate the evaluator.

| Field | Required evidence |
| --- | --- |
| `format`, `reportSha256` | `signlab-device-evidence/2` and the first grading run's exact fingerprint. |
| `device` | Object with `tier` of `reference` or `slower`, positive integer `logicalCores` and `memoryGiB`, `os` of Windows, macOS or Linux, and `powerMode` of balanced, performance or saver. |
| `approved`, `fixtureVersion`, `referenceVersion` | True only after approval and integrity review, plus two public version labels such as `v1.2` mapped privately to the exact fixture and unloaded predictions. |
| `probePassed`, `fallback`, `fallbackTested` | Actual probe outcome, `cpu` or `retry`, and the observed fallback test result. |
| `investigatedGaps` | Count of gaps individually reviewed against the report. Retain investigation notes privately. |
| `comparisons` | One paired comparison per unique approved session, as described below. |

Use the same frozen configuration, original media clock and real-time playback. A timed fake
camera can start before readiness or loop. Its aggregate timing report cannot supply human
labels. Use separately aligned whole-session runs with reviewed annotations and actual
presentation estimates. The [replay scorer](../apps/demo/src/performance/replayScoring.ts)
produces both comparison entries from the same session.

Use the command below for two sequential playbacks in a single isolated tab. Both use
the same model as the timing run. Set `--model` to the corresponding desktop ID.
The first pass supplies the unloaded reference. The second pass restarts both workers.
Its startup clock starts at restart. Only the separate cold and warm timing runs measure
navigation. A replay with a missing reference frame fails closed. Limit each file to
30 minutes. Split at reviewed idle boundaries before validation if needed.

    node benchmark/annotated.mjs "<development-manifest>" 0 --paired --visible --model=desktop-dense

For the private review record, use the JSON output as replay below. Verify the session
identity, signer split and machine match manually. The grader checks the browser,
build, model ID and hash, visible mode, source rate, camera target, tracking and delegate
against the timing report. Both scores must use the 30 FPS media clock.
Both playback summaries must account for every finalized decision through presentation,
including rejections. A late reply or expired result blocks review even during negative input.
A negative-only clip can have zero decisions.

```js
const comparison = {
  sessionSha256: "sha256:" + session.sha256,
  configuration: {
    visible: replay.visible, browser: replay.browser, tracking: replay.tracking,
    requestedDelegate: replay.requestedDelegate, delegate: replay.delegate,
    buildSha256: replay.buildSha256, modelId: replay.modelId, modelSha256: replay.modelSha256,
    sourceFrameRate: replay.sourceFrameRate, cameraTargetFps: replay.cameraTargetFps,
  },
  referencePass: replay.referencePass,
  pass: replay.pass,
  reference: replay.reference,
  trial: replay.score,
};
```

Include at least 100 events across all five prompts and 30 minutes of known negative input.
Each session keeps its own signed p95 from annotated end to presentation. The scorecard
reports the worst session p95 and checks missing samples separately. It compares all
matched reference events at one-frame boundary tolerance. One extra miss, duplicate or
false activation blocks review even at 99% agreement. Per-prompt recall includes descriptive
95% Wilson intervals. Repeated observations from one signer can be correlated, so avoid
generalizing those intervals to unseen signers.

Keep each reviewed aggregate card, fixture version, reference version, enabled fallback and
known limits together for the [training and dashboard comparison](https://github.com/peterbucci/signlab-platform/issues/34).
Run `npm run test:staging` to verify the grader with invented data. CI checks deterministic
behavior independently from hardware timing.
