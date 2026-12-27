# Measure browser performance

Check how well a browser and device keep up with the camera, then grade the result. The default camera
is generated, so timing alone says nothing about accuracy. See the
[performance reference](../reference/performance.md) for report fields and budgets.

## Time one model

Set up [local recognition](enable-local-recognition.md) with at least one export and the hand tracker.
Stop other heavy jobs. From `apps/demo`, run the short setup check, then the full measurement.

```sh
npm run --silent benchmark:reference -- --pairs=1 --seconds=3
npm run --silent benchmark:reference
```

The full run makes three cold and three warm passes of at least 60 seconds each and prints JSON. It
never uses a real webcam. These options go after `--`.

| Option | Effect |
| --- | --- |
| `--model=desktop-tcn` or `--model=desktop-lstm` | Time another model |
| `--visible` | Use a visible browser. Keep these results separate. |
| `--video=<approved-local.y4m>` | Add an approved 640 x 480, 30 FPS recording |

## Compare models

```sh
npm run --silent benchmark:compare -- --pairs=1 --seconds=3
npm run --silent benchmark:compare -- --model=desktop-dense --model=desktop-lstm
```

This needs at least two installed exports. Each model is measured separately, and the starting model
changes each round. To compare accuracy, use the [guided test](test-recognition-accuracy.md) or
[replay a reviewed session](replay-saved-gestures.md#replay-a-reviewed-session).

## Qualify a browser and device

One scorecard covers one device, browser, build and model. A `review` result means the measurements met
the [proposed budgets](../reference/performance.md#proposed-release-budgets) and a person still has to
assess support and accuracy. A `hold` result lists what failed or is missing. Neither approves a
release. The [first card](../benchmarks/device-v2.json) is on hold.

### Probe each browser

Repeat this on the reference laptop and a slower device.

```sh
npx playwright install chromium firefox webkit
npm run test:local -- --canvas=chromium
npm run test:local -- --canvas=firefox
npm run test:local -- --canvas=webkit
```

Record each browser version, any failing step and the fallback you saw. This does not test camera
permission, sustained speed or accuracy. Firefox and WebKit have
[known limits on Windows](https://github.com/peterbucci/signlab-research/blob/main/records/performance-history.md#initial-windows-limitations).

### Measure and grade

1. [Review the recording](record-and-annotate-sessions.md) first. Use native 30 FPS and keep recordings,
   reports and private hashes outside the repository.
2. Record the device tier, logical cores, RAM, OS, power mode and browser. Keep machine names and serial
   numbers private.
3. Run the measurement and grade it. Use a separate report for each model.

```sh
npm run --silent benchmark:reference -- --visible --model=desktop-dense --video="<approved-local.y4m>" > "<report.json>"
node benchmark/qualify.mjs "<report.json>"
node benchmark/qualify.mjs "<report.json>" "<review.private.json>"
```

In Windows PowerShell 5.1, replace the redirection with
`| Set-Content -Encoding utf8 "<report.json>"`.

The first grading run holds and prints the report fingerprint. The second adds the private review
below. Exit 0 means review, 1 means hold and 2 means invalid input. Investigate every gap over 100 ms.
Generated input always stays on hold. The timing runner supports Chromium only. Never substitute
results from another engine or device.

### Prepare the private review

Play one approved session twice, with the same model as the timing run.

```sh
node benchmark/annotated.mjs "<development-manifest>" 0 --paired --visible --model=desktop-dense
```

Each file can be up to 30 minutes. Split longer ones where nothing is happening before you check them.
Then write a JSON object with these fields, verifying each one against local records.

| Field | Required evidence |
| --- | --- |
| `format`, `reportSha256` | `signlab-device-evidence/2` and the fingerprint from the first grading run |
| `device` | `tier` (`reference` or `slower`), integer `logicalCores` and `memoryGiB`, `os` (Windows, macOS or Linux), `powerMode` (balanced, performance or saver) |
| `approved`, `fixtureVersion`, `referenceVersion` | True only after approval and integrity review, plus two public labels such as `v1.2` that you map privately to the exact fixture and predictions |
| `probePassed`, `fallback`, `fallbackTested` | The probe result, `cpu` or `retry`, and whether the fallback was tested |
| `investigatedGaps` | How many gaps you reviewed. Keep the notes private. |
| `comparisons` | One entry per approved session, built from the replay output |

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

Check the session identity, signer split and machine by hand. The grader checks everything in
`configuration` against the timing report. Include at least 100 signs across all five prompts and 30
minutes of footage without them. One extra miss, duplicate or false activation blocks review, and so
does a late reply. Results from one signer do not generalize to new signers.
