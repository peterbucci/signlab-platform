# Replay saved gestures and sessions

Score the installed models again on something you already recorded, with the camera off. Set up
[local recognition](enable-local-recognition.md) first, then pick the file you have.

| You have | Use |
| --- | --- |
| A guided test diagnostic file | [Re-evaluate a saved attempt](#re-evaluate-a-saved-attempt) |
| A complete guided session with rest and movement checks | [Benchmark gesture boundaries](#benchmark-gesture-boundaries) |
| A reviewed video and its session manifest | [Replay a reviewed session](#replay-a-reviewed-session) |
| A video and its `.review.private.json` file | [Resume annotation](record-and-annotate-sessions.md#record-and-review-in-the-browser) with **Open recording** |
| Only a score summary | It has no hand coordinates. Repeat the guided test with review enabled. |

## Re-evaluate a saved attempt

1. Before a [guided test](test-recognition-accuracy.md), enable **Review gestures after the test**.
   Save **Download attempt** or **Download diagnostics** before leaving.
2. Open **Evaluation** → **Re-evaluate Saved Attempts**.
3. Choose the file under **Diagnostic JSON** (up to 64 MiB).

This works offline. **Discard replay** or leaving the page clears the results and keeps your file. See
[how attempts are checked and matched](../reference/recognition-reports.md#saved-attempt-replay).

To compare the two wrist-centering versions, run
`node benchmark/pairedReplay.mjs --synthetic --output=<new-private-file.json>` from `apps/demo` with
all three exports installed. For an approved guided session, replace `--synthetic` with
`--development=<diagnostic.json>`. The output contains landmarks and must stay outside Git.

## Benchmark gesture boundaries

This tests whether different start and stop rules would catch more signs. Use a complete guided
development session with all three original models, including the rest and movement prompts. Never tune
on sealed #42 sessions or #17 qualification data.

Check **Benchmark gesture boundaries** before choosing **Diagnostic JSON**. To run the same benchmark
from `apps/demo`, run `npx playwright install chromium` once, then

```sh
npm run --silent benchmark:boundaries -- --development="path/to/development.json"
```

Chromium is disconnected before the file opens. Keep the report local. Exit 1 means a setup or input
error. Exit 2 means the original results could not be reproduced, so no alternatives are reported.

Read the [nomination rules](../reference/recognition-reports.md#boundary-benchmark) before acting on a
result.

## Replay a reviewed session

Use a development session you have
[recorded, annotated and checked](record-and-annotate-sessions.md). Python 3.10+ must be on the path.
From `apps/demo`, run one of these commands. The number after the manifest picks the session, starting
at zero.

```sh
node benchmark/annotated.mjs "<development.sessions.private.json>" 0 --model=desktop-dense --paired
node benchmark/annotated.mjs "<development.sessions.private.json>" 0 --models
```

- `--paired` plays the session twice with one model. The first pass must be complete.
- `--models` runs each installed model separately. Each pass starts fresh, so the frames can differ.
  Omit the other two flags when you use it.

Frames play once at their native rate through the same code as live recognition. Lost frames stay
missing. Before comparing scores, check that `sourceFrameRate` matches and `coverage.complete` is
true. A session with incomplete coverage, no decisions or missing results cannot show release
readiness. Use one frame rate per manifest, and 30 FPS for desktop qualification. Keep every report
private until it is reviewed.
