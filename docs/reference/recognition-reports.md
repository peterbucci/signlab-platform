# Recognition reports

How the guided test, saved attempts and replays are scored, and what each download contains. **Every
file here is private.** Keep them out of Git, issue attachments and public reports.

| File | Format | Made by |
| --- | --- | --- |
| Summary | JSON totals | **Download summary** in the guided test |
| Attempt or diagnostics | `signlab-guided-diagnostics/2` | **Download attempt** or **Download diagnostics** |
| Analysis | `signlab-paired-analysis/1` | **Download analysis** after a blind review |
| Boundary benchmark | `signlab-boundary-benchmark/1` | **Download benchmark** or `benchmark:boundaries` |

## Guided test scoring

- The first prediction for a prompt is its score. Later ones count as extras.
- A prompt with no prediction is a miss and stays in the total.
- A prediction during a no-sign check is a false activation.
- A gesture belongs to the prompt in which its first kept frame falls, even if the reply is late.
  Movement during preparation is excluded.
- The test assumes the signer followed the prompts. Use a
  [reviewed replay](../how-to/replay-saved-gestures.md#replay-a-reviewed-session) for real boundaries.

**Download summary** saves counts, confusions per sign, control durations, processed FPS, frame loss
and estimated display delay. Timing covers all models running together. It has no frames, landmarks,
device identifiers or individual attempts.

## Attempt diagnostics

With review on, hand coordinates stay in tab memory from **Begin test**. Capture is limited to 60
prompts, with at most 240 samples per action and 120 per preparation or final pause. The panel flags
anything cut short. **Discard diagnostics**, **New test** or leaving the page clears it. No camera
images are kept, and the app never uploads any of this.

The file holds each model's SHA-256, the prompt, source times and gaps in microseconds, tracking
interruptions, motion, thresholds, automatic boundaries and scores. Each tracked frame has 21
unmirrored XYZ points. A missing hand has `xyz: null`. `inputSeq` lists the frames each clip used, and
`inputComplete` is false when some are unavailable or null when the clip was never submitted.

## Reviewed start and end frames

- Choose visible hands at both ends, at least ten tracked frames and at least one inside the prompt.
- A tracking reset or a gap over 100 ms blocks scoring. Short losses inside the range are skipped, and
  missing samples are never filled in.
- Only the range changes. The models, v1 preprocessing and decision rules stay the same.
- Finishing the test stops the camera and tracker.

## Paired analysis

**Error Analysis** compares automatic and [reviewed
recognition](../how-to/test-recognition-accuracy.md#compare-automatic-and-reviewed-recognition).

- Both percentages divide by the **same eligible prompts**. A live miss counts as incorrect and can
  become a recovered miss. Unchanged includes two wrong guesses. No pairs means no rate.
- Each prompt is matched to its recording and its first blind score. Later edits never replace that
  score.
- A prompt is excluded for conflicting records, invalid or cut-off input, a different label, or a score
  change over 0.00001 on identical input. A problem with one model excludes the prompt for all of them.
- Rest and ordinary movement have separate false activation counts and times. Scoring one by hand
  cannot create a false activation.
- Tracking flags can overlap: lost hand, missing frames, no tracked hand, reset or a gap over 100 ms.
- The suggested next experiment follows the most common pattern. It does not prove a cause or choose a
  model to release.

**Download analysis** covers all signs, whatever filter is on. It has totals, timing, versions and the
suggested experiment, with no attempt IDs, hand samples or single predictions. Files from before blind
review cannot produce a paired score.

## Saved-attempt replay

These rules apply when you
[re-evaluate a saved attempt](../how-to/replay-saved-gestures.md#re-evaluate-a-saved-attempt).

- The file's format, settings, timestamps, frame IDs, boundaries and original scores are checked first.
  Version 1 files are accepted, but their model hashes cannot be verified.
- Saved boundaries are kept by default, and missing samples are never filled in.
- **Reproduced** counts predictions with the same top label and a score within 0.00001 of the original.
- **Matched sign attempts** pairs models by prompt. The first visible prediction counts. A prompt whose
  first input is incomplete is left out of comparisons.
- Prompts that were never recorded are listed separately from misses. Older files and single attempts
  cover only the prompts they contain.
- Median offline inference times only the model. A replay cannot test the tracker.

## Boundary benchmark

These rules apply when you
[benchmark gesture boundaries](../how-to/replay-saved-gestures.md#benchmark-gesture-boundaries).

- The original boundaries and every visible prediction must be reproduced first, within 0.00001.
  Otherwise the benchmark stops. Check **Recording quality and exclusions** before comparing results.
- [Sweep v1](../../apps/demo/resources/boundary-sweep-v1.json) changes one rule at a time: earlier start
  frames, thresholds, start and settling counts, cooldown and a longer pause. Every rule uses only what
  was known at that moment.
- Compare the same eligible prompts for each pair. False activation rates use rest and movement time
  separately. Skipped frames, splits and merges are estimates. Camera loss and display delay are unknown.
- A rule is nominated only with equal coverage, every sign and measurable controls. At least one model
  must gain and none may lose. Misses, extras, false activations and simulated p95 wait must not
  increase. The largest gain wins, and ties follow sweep order. Otherwise keep the original.
- Confirm a nomination in fresh live sessions for #74. The benchmark never changes the live detector.

## Timed event scoring

`scoreReplay(session, trial, reference?)` in
[replayScoring.ts](../../apps/demo/src/performance/replayScoring.ts) follows the
[matching rules](performance.md#verify-detection-under-load). Use one approved development session at a
time.

- Annotations include their start and exclude their end, in absolute media microseconds. Pass original
  frame times in `sourceTimesUs`, relative to the start of the file. Never reset the origin to the first
  frame received.
- Repeated, reversed or out-of-range times are rejected. A rising webcam clock does not prove that
  playback never looped.
- Check `coverage.complete` before using a result. Gaps leave every annotation in the total.
- The false activation rate counts unmatched, nonduplicate signs whose midpoint falls in a known negative
  interval. It is unavailable for incomplete playback or no negative time.
- Paired agreement needs the same label and both boundaries within one frame of the unloaded run.
