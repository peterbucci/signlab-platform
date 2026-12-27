# Recognition reports

How the guided test, saved attempts and replays are scored, and what each downloaded file contains.
All of these files are private development evidence. Keep them out of Git, issue attachments and
public reports.

| File | Format | Made by |
| --- | --- | --- |
| Summary | JSON aggregates | **Download summary** in the guided test |
| Attempt or diagnostics | `signlab-guided-diagnostics/2` | **Download attempt** or **Download diagnostics** |
| Analysis | `signlab-paired-analysis/1` | **Download analysis** after a blind review |
| Boundary benchmark | `signlab-boundary-benchmark/1` | **Download benchmark** or `benchmark:boundaries` |

## Guided test scoring

In **Models in this test**, **Last prediction** follows each new prediction. **Current sign** shows
the first scored label for each model and whether it matched the requested sign. It clears for the
next prompt. A missed prompt stays in the denominator. Additional predictions count as extras. A
prediction during a no-sign check is a false activation. Each gesture belongs to the window
containing the first frame kept by the detector, even if its prediction arrives later. Preparation
movements are excluded. A one-second pause after the final check allows the last result to appear.
The prompts assume the signer followed the instructions. Use
[approved annotated replay](../how-to/replay-saved-gestures.md#replay-a-reviewed-session) to measure
actual sign boundaries.

**Download summary** saves aggregate counts, per-sign confusions, control durations, processed FPS,
frame loss and estimated finalization-to-display delay as JSON. Timing includes all models running
together. A missing camera frame counter makes the loss total unknown. The summary excludes frames,
landmarks, device identifiers and individual attempts. Keep summaries private.

## Attempt diagnostics

Review keeps coordinates in tab memory starting at **Begin test**. At 30 FPS each completed prompt
normally includes two seconds of preparation and up to one second of settling, extended when a
scored clip finishes later. Capture is bounded to 60 prompts with at most 240 processed samples per
action and 120 per preparation or final pause. The panel flags truncated windows. **Discard
diagnostics** clears the review while leaving your scorecard available. Starting a **New test** or
leaving the test page also clears diagnostics. No camera images are retained.

**Download attempt** saves just the selected prompt and its surrounding context. After the test,
**Download diagnostics** saves all recorded attempts. Both write private local JSON files in
`signlab-guided-diagnostics/2` format. They include each model's SHA-256 hash, the cue, source times
and gaps in microseconds, tracking interruptions, motion, thresholds, automatic boundaries, scores
and first-guess outcomes. Each tracked frame contains 21 unmirrored XYZ triples in landmark order. A
missing hand has `xyz: null`. Each clip's `inputSeq` identifies the retained source frames shared by
the classifiers. `inputComplete` is false if some inputs are unavailable and null if the clip was
never submitted. The app never uploads this information. Clearing the review leaves downloaded files
on disk. Keep them out of Git, issue attachments and public reports.

## Reviewed start and end frames

Choose visible hands at both ends, at least ten tracked frames, and at least one tracked frame
inside the prompt. A tracking reset or a gap over 100 ms between frames or observations blocks
scoring. Brief interior hand losses are skipped. Missing observations are never filled in. The
comparison reuses the verified inference worker and the original desktop v1 preprocessing,
resampling, labels, decision rules and installed weights (Dense #459, TCN #439 and LSTM #417). Only
the interval changes. Finishing stops the camera and tracker immediately. A session with recorded
attempts keeps its inference worker until discard, exit or a new test. No model is downloaded again,
trained or updated during review.

## Paired analysis

**Error Analysis** compares automatic and [reviewed
recognition](../how-to/test-recognition-accuracy.md#compare-automatic-and-reviewed-recognition).

- The original scorecard counts every completed prompt, including early prompts when recording
  started late. Extra visible guesses are counted separately. Rest and ordinary movement each have
  their own live false activation count and exposure time. Scoring a control manually cannot create
  a false activation.
- Both accuracy percentages divide correct predictions by the **same eligible sign prompts**. A live
  miss counts as incorrect and can become a recovered miss. Improved and worsened count changes in
  correctness. Unchanged includes two incorrect guesses. Zero pairs has no rate.
- The app joins the completed prompt, its recorded window and its first blind score by prompt number
  within the test. It checks the source window and observations, model order and hashes, labels,
  decision rule, preprocessing and input range. Conflicting records, duplicate windows, invalid
  intervals and truncated inputs are excluded. A different label or a score change over 0.00001 on
  identical input also excludes the prompt. A problem for one model excludes the pair for all
  models. Later exploratory edits never replace the first blind score.
- Exclusions count prompts once. Invalid automatic clips count each affected clip, including extras.
  Tracking flags can overlap. Loss means that a tracked hand disappeared and returned within the
  prompt. The report also checks for missing frames, no tracked hand, resets and gaps over 100 ms.
  It retains the original frame loss and display delay estimates.
- The next experiment follows the most frequent pattern across distinct prompts. Check tracking
  where errors coincide with tracking flags. Test alternate boundaries after clean recoveries or
  changes in correctness. Check classifier inputs for the same wrong label on clean, changed
  intervals. Ties or no signals suggest collecting more blind reviews. These observations cannot
  establish causation or select a model for deployment.

**Download analysis** saves `signlab-analysis.json` (`signlab-paired-analysis/1`) for all signs,
regardless of the current filter. It contains aggregate counts, timing, model and preprocessing
versions, and the suggested experiment. No attempt IDs, hand samples, clip boundaries or individual
predictions are included. Keep development results local and separate from the annotated recordings
in #42 and qualification evidence in #17. Prior diagnostic files lack first blind reviews, so
re-evaluating them cannot reconstruct a paired score.

## Saved-attempt replay

These rules apply when you
[re-evaluate a saved attempt](../how-to/replay-saved-gestures.md#re-evaluate-a-saved-attempt).

- The app checks the diagnostic format, XYZ layout, detector settings, feature plan, timestamps,
  frame IDs, prompt boundaries and original scores. Each clip must declare the same ordered IDs as
  its retained observations. Dropped callbacks and missing hands can leave gaps. By default, the app
  preserves the saved boundaries. It never fills missing samples. Older version 1 files are still
  accepted, but the original model hashes cannot be verified from those recordings.
- Every installed model uses its pinned label order and first-maximum decision rule. **Reproduced**
  counts replayed predictions with the same top label and an absolute score difference at most
  `0.00001`, the tolerance used for the synthetic desktop sweep. Missing original scores are omitted
  from that check. A complete unpresented clip can be checked but never scores.
- **Matched sign attempts** pairs models by the original prompt number within this file. The first
  visible prediction counts. Later guesses are extras. A prompt without a visible label is a miss.
  An incomplete first input excludes that sign from comparisons, even when a later clip is intact.
  **Inspect model** shows per-sign confusion, first scores and clip checks. During idle and
  unrelated motion, each visible activation counts separately.
- Session downloads include counts by cue so opting in partway still preserves every completed
  prompt in the totals. Unrecorded prompts stay separate from misses. For older downloads without
  these counts and for individual attempts, totals cover only the prompts in the file.
- Median offline inference measures each model's ONNX calls. It excludes setup, tracking,
  preprocessing and display. Saved landmarks cannot test the tracker. These development diagnostics
  stay separate from [sealed evaluation](../how-to/record-and-annotate-sessions.md). Share
  only generated examples or reviewed aggregates.

## Boundary benchmark

These rules apply when you
[benchmark gesture boundaries](../how-to/replay-saved-gestures.md#benchmark-gesture-boundaries).

- The benchmark merges overlapping context, preserves gaps and resets, and recomputes motion from
  XYZ in source order. It checks original boundaries, retained inputs and every visible prediction,
  including extras, to the same tolerance as saved-attempt comparison. A mismatch or no verifiable
  prediction stops the sweep. A truncated window, insufficient history, unfinished movement or
  unknown visibility can exclude a prompt. Inspect **Recording quality and exclusions** before
  comparing results.
- [Sweep v1](../../apps/demo/resources/boundary-sweep-v1.json) varies one rule at a time. It tests three earlier
  frames, separate start and end thresholds, start and settling counts, cooldown and three extra
  frames for a potential pause. All rules use only observations available at the time. The trigger
  assigns each clip to a prompt after detection, even if earlier frames enter the model. Manual
  full-window rescoring stays separate. Identical classifier inputs reuse scores within this file.
- Compare the same eligible prompts for each pair. The export also reports original totals and
  unknown outcomes. Splits and merges estimate changes from overlapping intervals. False activation
  rates use observed rest and movement time separately. Missing exposure gives no rate. Callback
  gaps estimate skipped processing. Actual camera loss and browser display latency are unknown. The
  simulation assumes each new prediction reaches the screen and charges all waiting frames from the
  last movement through finalization, including any discarded pause frames.
- A nomination requires equal coverage, every sign, measurable controls, a net gain on at least one
  model and no net loss on any model. Misses, extra guesses, false activations in either control and
  the 95th percentile of simulated wait must not increase. The largest total net gain wins, with
  ties resolved in sweep order. Otherwise keep the original detector. Verify any nomination in fresh
  live sessions for #74. No result changes camera settings, scores or the live detector.

## Timed event scoring

`scoreReplay(session, trial, reference?)` in
[replayScoring.ts](../../apps/demo/src/performance/replayScoring.ts) implements the [matching
protocol](performance.md#verify-detection-under-load). Use one approved development session at a
time. Annotation intervals are half-open, in absolute media microseconds. The scorer subtracts
`sourceStartUs`. Pass original frame timestamps in `sourceTimesUs`, relative to the start of the
file before simulated losses. Never reset the origin to the first frame received after startup. An
increasing webcam clock alone cannot prove that playback has not looped.

The scorer rejects repeated, reversed and out-of-range timestamps. Check `coverage.complete` before
using any result. Truncation and interior gaps leave all annotations in the denominator. Use the
same clock for decision boundaries and optional presentation estimates. Missing times stay missing.
Only accepted targets can match. The false activation rate uses unmatched, nonduplicate targets
whose midpoint falls inside a known inactive or other interval. The rate is unavailable for
incomplete playback or zero negative duration. The paired agreement fraction requires the same label
and both boundaries within one frame of the unloaded prediction. Only publish reviewed aggregates.
Keep session identities, recordings and traces private.
