# Replay saved gestures and sessions

Score the installed models again on something you already recorded, with the camera off. Set up
[local recognition](enable-local-recognition.md) first, then pick the file you have.

| You have | Use |
| --- | --- |
| A guided test diagnostic file | [Re-evaluate a saved attempt](#re-evaluate-a-saved-attempt) |
| A complete guided session with rest and movement checks | [Benchmark gesture boundaries](#benchmark-gesture-boundaries) |
| A reviewed video and its session manifest | [Replay a reviewed session](#replay-a-reviewed-session) |
| A video and its `.review.private.json` file | [Resume annotation](record-and-annotate-sessions.md#record-and-review-in-the-browser) with **Open recording** |
| Only a score summary | It contains no hand coordinates. Find the diagnostic file or repeat the guided test with review enabled. |

A video and its review file cannot replace a diagnostic export.

## Re-evaluate a saved attempt

1. Before a [guided test](test-recognition-accuracy.md), enable **Review gestures after
   the test**. Use **Download attempt** for one prompt or **Download diagnostics** for all recorded
   attempts. Save the file before leaving the test.
2. Open **Evaluation** → **Re-evaluate Saved Attempts**. The page loads all installed desktop
   classifiers from the local launcher and verifies the model files.
3. Choose the file under **Diagnostic JSON** (up to 64 MiB).

The camera stays off. Import, comparison and discard work offline. The worker closes after scoring.
**Discard replay** or leaving the page clears the results. The original download stays on disk. See
[how saved attempts are checked and matched](../reference/recognition-reports.md#saved-attempt-replay).

### Compare wrist-centering versions

For [paired wrist-centering experiments](https://github.com/peterbucci/signlab-research/blob/main/studies/centering-protocol.md), run
`node benchmark/pairedReplay.mjs --synthetic --output=<new-private-file.json>` with all three
verified exports installed. For an approved guided session, replace `--synthetic` with
`--development=<diagnostic.json>`. The output contains landmarks and must stay outside Git. Run
`npm run test:staging` for synthetic checks of the bridge without any model files.

## Benchmark gesture boundaries

In **Re-evaluate Saved Attempts**, check **Benchmark gesture boundaries** before choosing
**Diagnostic JSON**. Use a complete guided development session with all three original models,
including the rest and ordinary movement prompts. Leave #42 sealed sessions and #17 qualification
data out of tuning. Isolated sign recordings cannot measure false activations between signs.

To run the same benchmark from `apps/demo`, install the local assets as above and run
`npx playwright install chromium` once. Supply the path to your private download.

```sh
npm run --silent benchmark:boundaries -- --development="path/to/development.json"
```

The command starts the local demo, verifies the three models and disconnects Chromium before it
opens the file. Standard output and **Download benchmark** contain the same aggregate report
(`signlab-boundary-benchmark/1`). Keep the report local. Exit code 1 indicates a setup or input
error. Exit code 2 means baseline verification failed and the report contains no alternatives.

Before acting on a nomination, read the
[sweep and nomination rules](../reference/recognition-reports.md#boundary-benchmark).

## Replay a reviewed session

Use a development session you have already
[recorded, annotated and checked](record-and-annotate-sessions.md). Python 3.10+ must be
on the path because the benchmark first runs the offline review checks.

From `apps/demo` with local assets installed, run the first session with one model or all three.

```sh
node benchmark/annotated.mjs "<development.sessions.private.json>" 0 --model=desktop-dense --paired
node benchmark/annotated.mjs "<development.sessions.private.json>" 0 --models
```

`--paired` repeats the same source with the same model. It requires a complete first pass.
`--models` runs each installed model in isolation. Check each score's `sourceFrameRate` and
`coverage.complete` before comparing results. A lost callback stays missing. The scorer uses
the next source frame boundary for an exclusive clip end and allows one source frame of drift
for paired agreement (33,334 µs at 30 FPS, 50,000 µs at 20 FPS). The browser camera target
remains 30 FPS even when replaying historical material. Keep all reports private until reviewed.

The number after the manifest is the zero-based session index. A development session can be
evaluated before the corpus meets the coverage target.

The file is read locally after worker setup. The benchmark supplies 640 × 480 Y4M frames once at
their native rate through the same capture, tracking, classification and presentation code as live
mode. The synthetic preview is a placeholder. Missing callbacks are skipped on the original
timeline. Incomplete coverage, no decisions or missing presentations cannot establish release
readiness. Only the aggregate pass and score leave the page. Never publish unreviewed reports.

### Compare installed models

`--models` evaluates the same approved recording with each primary in isolation. Each pass starts
fresh, so frame delivery can differ. Inspect coverage alongside misses, false activations,
abstentions and latency. This development report cannot qualify a release. Use the live comparison
checkbox when identical detected frame sequences are required. Use `--model=desktop-tcn --paired`
for a paired run of one model. Omit both flags when using `--models`. Supply one native rate per
manifest. Use 30 FPS for desktop qualification. Historical 20 FPS sessions remain separate and are
never upsampled.
