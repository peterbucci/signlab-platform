# Record and annotate sessions

Record continuous signing, mark where each sign starts and ends, and export a private session file
that can score a model. The [performance protocol](../reference/performance.md#verify-detection-under-load)
needs at least 100 signs across all five prompts and 30 minutes of footage without target signs. No
verified sessions exist yet.

## Before reading private material

Have the data steward confirm permission for the purpose, derived features, internal evaluation and
retention, using the authoritative records. Check for withdrawal and expiry before each use. Follow the
[collection and approval requirements](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/governance/README.md)
before any new recording.

- Keep media, annotations, derived copies, identifiers, consent evidence and hashes in restricted
  storage outside the checkout and CI. Keep identity mappings separate.
- Release only aggregate results, with permission and review.
- Use a separate restricted folder for each purpose. Include browser downloads and backups in the
  retention plan.
- Quarantine uncertain inputs. Never set a review flag to get past a failed check.

The tools check the recorded statements and file integrity. They cannot confirm an approval, detect
a withdrawn one, judge a label or delete files when retention ends.

## Record and review in the browser

You need desktop Chrome or Edge, a camera that delivers 640 x 480 at 30 FPS and a writable private
folder. No recognition models are required. From `apps/demo`, run `npm run demo`, then open **Record &
Annotate**.

1. Enter the signer and approval IDs, the retention deadline and the permitted use. The deadline
   means 00:00 UTC at the start of that day. Confirm current permission. **Start camera** shows a
   silent, unmirrored preview.
2. Choose a plan. **Guided practice** gives five-second cues for one minute. The five-minute pilot
   repeats them. Use free recording for continuous signing or long stretches without signs. Allow
   830 MB per minute.
3. Select **Record session**, choose the folder and keep the tab visible. Hiding it interrupts the
   take. **Stop recording** finishes early. Wait for the video and its timing file to be checked.
4. Step to the first frame and choose **Set start**. On the last included frame, choose **Set end**.
   Choose a label, any scenarios you saw and the review status, then **Add interval**. With the
   timeline focused, Space plays or pauses and I and O mark frames.
5. **Download review** after editing and before leaving. Keep the latest copy beside its unchanged
   Y4M video.
6. **Export manifest** saves a single-session `*.sessions.private.json`. Put it beside the video.

To resume, choose **Open recording**, enter the same permission details and select the video and its
`*.review.private.json` together.

### Rules for labeling

- Label what happened, not what the cue asked for. Include failed attempts.
- Label signs and negative periods separately. Unmarked time stays unknown.
- Keep uncertain or cut-off signs pending and resolve them before exporting.
- Mark an interval reviewed only after checking both edges and its label. Review it again after any
  change.
- Keep pilot, tuning, fresh confirmation and tracker comparisons separate, with a private history of
  use. Freeze settings before fresh confirmation. Never move a signer or source used for decisions
  into sealed evaluation.

### Fix a problem with a recording

| Problem | What to do |
| --- | --- |
| Recording was interrupted | Inspect the folder for an empty or partial file before retrying. |
| The timing file was not saved | Use **Download review** immediately. The recording needs its measured times to reopen. |
| The take stays in draft review | Camera timing was uneven: a gap over half a frame off, drift over one frame or fewer than two frames. Check the reported gaps and drift before labeling. |
| The Y4M came from elsewhere | Supply its original UTC start time and the frame zero timestamp in microseconds. Use zero only when the source clock starts there. Check that it is native 30 FPS. |

Missing frames are never filled in. Passing the timing screen does not prove native timing, so check
alignment by hand before confirming.

## Combine reviewed takes

From the repository root, use a new version and a new output path. Combine only takes approved for the
same purpose, and keep the inputs, videos and output in one restricted directory.

```sh
python -B tools/combine_sessions.py pilot-v1 "<set.sessions.private.json>" "<a.sessions.private.json>" "<b.sessions.private.json>"
```

This also runs the offline check and never overwrites a file. Exit 0 saves a complete set. Exit 1
saves the set and reports missing coverage. Exit 2 rejects it. For sealed material, the authorized
evaluator adds `--evaluation-against "<development.sessions.private.json>"` before the version, for
all relevant development history.

## Run the offline check

Use Python 3.10+ from the repository root. The second command is only for the authorized evaluator
and checks both splits for overlap.

```sh
python -B tools/check_sessions.py "<development.sessions.private.json>"
python -B tools/check_sessions.py "<development.sessions.private.json>" --evaluation "<evaluation.sessions.private.json>"
```

The report lists counts per prompt and scenario and what is still missing. See the
[manifest fields and exit codes](../reference/session-manifests.md). Only 30 FPS sessions count
toward the current models. Without `--evaluation`, overlap between splits stays unchecked.

## Next step

[Replay a reviewed session](replay-saved-gestures.md#replay-a-reviewed-session) to score a model.
