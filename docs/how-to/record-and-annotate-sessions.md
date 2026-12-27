# Record and annotate sessions

The [performance protocol](../reference/performance.md) requires human-reviewed signing sessions. The
[upstream replay](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/reports/candidate-event-detector-constructed-replay-v1.md)
uses invented observations. The [historical clips and desktop attempts](https://github.com/peterbucci/signlab-research/blob/main/records/migration.md) lack
evidence of permission for this evaluation and independent continuous-session labels.
The initial inventory found **zero verified sessions**. The shortfall is 100 target events
across all five prompts and 30 minutes of known negative input for the first comparison.
The guided webcam exercise is a development check. Its prompts are not independently reviewed
annotations, and its results do not count toward this coverage.

## Before reading private material

Have the data steward verify current permission for the intended purpose, feature derivation,
internal evaluation and retention using authoritative records. Check for withdrawal and expiry
before each use. Follow the
[collection and approval requirements](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/governance/README.md)
before considering any new recording. Keep original media, annotations, derived copies,
identifiers, consent evidence and hashes in restricted storage outside the checkout and CI.
Keep identity mappings separate. Only release aggregate results with permission and review.

The checker validates the recorded assertions and file integrity. It cannot authenticate an
approval, inspect a pose, adjudicate a label, detect a revoked grant elsewhere or authorize use.
Quarantine uncertain inputs. Never set review flags to bypass a failed check.

## Record and review in the browser

No recognition models are required. From `apps/demo`, run `npm run demo`, then open **Record &
Annotate** in desktop Chrome or Edge.

1. Enter the signer and approval IDs, retention deadline and permitted use. Confirm current
   permission. **Start camera** shows a silent, unmirrored preview.
2. Try **Guided practice** for one minute (about 830 MB) or choose a longer plan. Select **Record
   session**, choose a private folder and keep the tab visible. **Stop recording** finishes early.
   Wait for the video and its timing file to be checked.
3. Scrub or step to the first frame and choose **Set start**. On the last included frame, choose
   **Set end**. Choose a label, any observed scenarios and the review status, then **Add interval**.
   With the timeline focused, Space plays or pauses and I and O mark frames.
4. **Download review** saves a new copy of the edits. Keep it beside the Y4M video. To resume,
   choose **Open recording**, enter the same permission details and select the video and latest
   review JSON together. **Export manifest** prepares reviewed intervals for offline checks.

The recorder never labels a sign from a prompt. Camera timing problems can restrict a take to draft
review.

### Rules for recording and review

Audit existing material first. Use a separate restricted folder for each purpose.
Enter stable signer and approval tokens, the permitted use and the retention deadline. The date
means 00:00 UTC at the start of that day. Choose a cutoff within the actual grant. Verify
permission again when reopening a session. The app cannot verify a consent document or remove
files when retention ends. Include browser downloads and backup copies in the retention plan.

- **Record video** requires desktop Chrome or Edge on loopback, a camera delivering 640 x 480 at
  30 FPS and a writable folder. Preview comes first. Recording begins only after folder selection.
  Guided practice gives five-second cues for one minute. The five-minute pilot repeats that sequence.
  Use free recording for continuous signing or longer stretches of negative input. Allow about
  830 MB per minute or 4.15 GB per full take. No microphone, recognition or upload is involved.
- Keep the tab visible. Hiding it interrupts recording. After **Stop recording**, wait for the
  integrity check and initial timing file. A cancelled or interrupted take may leave an empty
  or partial file. Inspect the private folder before retrying. If saving timing fails, use
  **Download review** immediately. A SignLab recording needs its measured frame times to reopen.
- **Open recording** accepts one Y4M and its matching `*.review.private.json` together. For a
  compatible external Y4M without a review, supply the original UTC recording time and frame
  zero timestamp in microseconds. Only use zero when the source clock starts there. External
  files use the declared constant frame rate. Verify native cadence independently. Keep
  historical 20 FPS material for separate review.
- Mark the first and last included frames. Inspect what happened, including failed attempts,
  instead of copying the cues. Label signs and negative periods separately. Unmarked time stays
  unknown. Keep uncertain or cut-off signs pending. Resolve them before exporting. Only mark an
  interval reviewed after checking both edges and its label. A changed interval needs review again.
- Download a review after edits and before leaving. Keep the latest copy with the unchanged
  video. The review stores private permission details, purpose, timestamps, labels and video
  SHA-256. Reopening checks the selected pair and requires fresh final confirmation. The digest
  detects a different video but cannot authenticate the review or any permission.
- **Export manifest** downloads a single-session `*.sessions.private.json` after review. Put
  it beside the Y4M. The private version starts with the selected purpose. Only sealed
  evaluation maps to the evaluation split. Keep pilot, tuning, fresh confirmation, tracker
  comparisons and optional profile work distinct even though v1 groups them under development.
  Keep a private use history across versions. Freeze settings before fresh confirmation.
  Never reassign a decision source or signer to sealed evaluation.

The recorder stores one frame per delivered image and keeps the camera timestamps. It never
inserts replacement frames. As a conservative screen for fixed-rate replay, a gap differing
from one nominal period by more than half a period, peak drift over one frame or fewer than two
camera frames keeps the take in draft review. Inspect the reported gap count and drift before
labeling a long take. Passing this screen alone cannot prove native timing. The editor uses the
measured timestamp of the first included frame and the next frame after the last included one.
At the end of the file the exclusive edge equals the fixed-rate playback duration plus the
original start. Check alignment by hand before confirming.

### Combine reviewed takes

From the repository root, use a new private version and a new output path. Keep the input
manifests, their videos and the output in one restricted directory outside the repository.
Combine only takes approved for the same purpose. Substitute the real absolute paths.

```sh
python -B tools/combine_sessions.py pilot-v1 "<set.sessions.private.json>" "<a.sessions.private.json>" "<b.sessions.private.json>"
```

The command preserves input order, runs the offline audit and never overwrites a manifest.
Exit 0 saves a set meeting the coverage checks. Exit 1 also saves the set and reports missing
coverage. Exit 2 rejects the set. For sealed material the authorized evaluator supplies
`--evaluation-against "<development.sessions.private.json>"` before the version. Check against
all relevant development history. This comparison can only detect overlap in the supplied data.

## Run the offline check

Only a [private session manifest](../reference/session-manifests.md) can be checked.

Run from the repository root with Python 3.10+. Substitute restricted local manifest paths.
The first command reads only development material. The second is for the authorized evaluator
at qualification and checks both splits for leakage.

```sh
python -B tools/check_sessions.py "<development.sessions.private.json>"
python -B tools/check_sessions.py "<development.sessions.private.json>" --evaluation "<evaluation.sessions.private.json>"
```

The command reads every listed file to verify its digest. It writes a single
`signlab-session-audit/1` JSON report to stdout or a fixed error code on failure.
Review `sourceFrameRate`, counts per prompt and scenario, and remaining shortfalls for each split
independently. The rate is `null` for an empty manifest. Only 30 FPS sessions can establish
coverage for the current desktop-model demo.
An omitted evaluation split appears as `null` and leaves cross-split separation unverified.

Exit 0 means each supplied split meets the coverage checks, 1 means incomplete coverage and 2 means
invalid input. See the [exit codes](../reference/session-manifests.md#audit-exit-codes).

## Next step

[Replay a reviewed session](replay-saved-gestures.md#replay-a-reviewed-session) to score a model.
