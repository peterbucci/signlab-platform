# SignLab browser demo

Use Node.js 24.20.0 and npm 11.19.0. From the repository root, run the following commands.

```sh
cd apps/demo
npm ci
```

## Visitor site

For a release rehearsal, use the [static release guide](../../docs/STATIC_RELEASE.md). With
Playwright Chromium installed and OpenSSL on PATH, run
`npm run release:check -- --output=../../../review-90` from this directory in a disposable checkout.
Choose a fresh output folder outside the repository. Run
`npm run release:verify -- ../../../review-90/site` before handoff. Neither command publishes.

Run `npm run dev` and open the printed URL. Use **Menu** on a narrow screen.

1. **Overview** introduces the platform. Toggle the lines to inspect the 21 landmarks. **Studio**
   opens the same four-chapter storyboard with sample inputs. Pick a chapter or use **Next
   chapter**.
2. **Demo** illustrates **Hello**. Choose **Start**, **Move** or **Finish**, play or pause the
   six-second sequence, drag the slider or use its arrow keys. A transcript is available. The
   wrist-relative hand drawing comes from the original public `HandDiagram`. Poses, labels and
   schematic artwork follow [approved Version 2](../../docs/design/v2/SignLab-Public-v2.html). No
   participant material, prediction, camera access or model is involved.
3. **Engineering** separates working tools from planned integrations. **About** explains the
   five-gesture scope and limitations.
4. On **Overview**, choose a classifier and follow **Explore the evidence**. In **Research**, hold a
   classifier or an input fixed, switch between the matched and full sets, then compare accuracy,
   median and p95 CPU time, or parameters. The cards show each seed and checkpoint size.

The storyboard in `src/public/StudioTour.tsx` reserves the video area on Overview and Studio. Keep
it as the accessible fallback when a cleared recording, captions and transcript are ready. Review
media permissions, release allowlists and content security policy before adding any asset.

The [public study export](../../docs/PUBLIC_STUDY.md) describes the reviewed #100 fields and
regeneration checks. Both charts use the same bundled JSON. Builds need only this app and its locked
dependencies. No experiment archive or private Studio state ships here.

Run `npm run build` to generate and check the visitor site in `dist/`. Only the contents of this
directory belong in a static preview. Keep the development server, local tools and private assets
off public hosts. Installing models locally leaves this output unchanged.

For a local offline preview, run `node node_modules/vite/bin/vite.js preview --host 127.0.0.1` after
building. The three static files can be served without internet access. Once loaded, every internal
route works with networking disabled. A reload still needs the static host. External source and
protocol links need internet access. There is no service worker or persistent cache.

## Local camera tools

From `apps/demo`, run the local launcher with the same dependencies.

```sh
npm run demo
```

Open the printed loopback URL (normally `http://127.0.0.1:4176/`). In **Live Recognition**, choose
**Start camera** and allow video access. Keep one hand in view. With recognition enabled, start at
rest, make one gesture and pause at rest again. Choosing a prompt changes the instructions only.
**Camera Help** covers framing, permission errors and missed signs. Camera controls sit below the
preview or beside it on short landscape screens. Open **Model settings** below the camera to select
a model or compare several on one movement. Expand **Tracking details** under the prediction to see
frame counts. **Stop camera** releases the camera. Press Ctrl+C in the terminal to stop the server.
Use `npm run demo -- --port=4177` if the default port is busy.

On a clean checkout, **Preview only** lets you check camera access without making predictions.
**Record & Annotate** works without recognition assets. **Evaluation** requires the
[local models and tracker](#enable-local-recognition). The visitor site and local tools both run
without Python or a research API. Use **Menu** on narrow screens. See the
[navigation map](../../docs/ARCHITECTURE.md#local-navigation-and-existing-bookmarks) for earlier
names and bookmarks.

### Open saved work

- **Compare a saved attempt.** In **Evaluation**, open **Guided Recognition Test** and enable
  **Review gestures after the test** before starting. Use **Download attempt** for one prompt or
  **Download diagnostics** for all recorded attempts. Save the file before leaving the test. Open
  **Evaluation** → **Re-evaluate Saved Attempts**, then choose the file under **Diagnostic JSON**.
  The models compare the saved hand coordinates with the camera off.
- **Resume video annotation.** Choose **Record & Annotate** → **Open recording**. Confirm the
  original permission details and select the `.y4m` video and latest `.review.private.json` file
  together. Check each interval and choose **Download review** to save changes.
- **Only have a score summary?** It contains no hand coordinates. Find the diagnostic file or repeat
  the guided test with review enabled. A video and its review file cannot replace a diagnostic
  export.

## Record and annotate a signing session

Open **Record & Annotate** locally in desktop Chrome or Edge. No recognition models are required.
Check the [permission and collection protocol](../../docs/EVALUATION.md) first. Only use approved
recordings. Keep all files in private storage outside the repository.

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
review. See the [session guide](../../docs/EVALUATION.md#record-and-review-in-the-browser) for the
timing rules, approved external files and combining several takes.

## Enable local recognition

Use the original private desktop checkpoints for local evaluation. The launcher verifies the exports
in `artifacts/comparison/` and the hand tracker in `artifacts/mediapipe/` under the repository root.
Without any desktop exports, recognition stays off. The earlier SignLab TCN bundle and GRU export
are ignored, including previously cached versions. Installing the verified hand tracker alone
enables camera preview only.

### Choose a local model

The launcher offers installed exports in this order and selects the first one available. The
[original experiments](../../docs/MIGRATION.md#what-is-available-immediately) used the same
repeatedly inspected clip split. The desktop feedback sessions were separate and uncontrolled. Their
counts help choose a starting point and cannot predict performance for a new signer.

| Original run           | Correct on labeled desktop attempts | Correct on reused clips | Private export       |
| ---------------------- | ----------------------------------: | ----------------------: | -------------------- |
| Dense + Attention #459 |                              74/101 |                   52/62 | `desktop-dense.onnx` |
| TCN #439               |                              69/100 |                   54/62 | `desktop-tcn.onnx`   |
| LSTM #417              |                              64/100 |                   51/62 | `desktop-lstm.onnx`  |

Only four original runs had scored desktop attempts. GRU #354 scored 45/100 live despite getting
53/62 on clips. The shortlist prioritizes live results. The historical registry called #459 `mamba`,
but its saved graph uses dense layers and attention.

Open **Model settings** while the camera is stopped. **Compare on the same gesture** runs the
installed originals on one shared v1 tensor. The primary controls the headline and optional speech.
Leave comparison off for the least work per prediction. Only the selected models load on camera
start. **Live Recognition** saves no video or gesture history.

All three request 30 FPS and track one hand without pose estimation. Motion uses x, y and z for all
21 hand landmarks. A clip starts on the third consecutive moving frame and ends after six quiet
frames. Visible settling frames stay in the clip. Missing hands count toward settling without adding
rows. After at least ten observations, the detector sends a completed clip for classification and
enters a five-frame cooldown. Each model ranks five labels and returns the highest even if the
motion is ambiguous. Browser MediaPipe Tasks and the original Python Hands tracker can produce
different landmarks. The actual frame rate depends on the device.

### Try the retrained model locally

Dense + Attention v2 (seed 42) is an optional comparison in **Live Recognition**. Follow the
[private export and verification steps](../../docs/BROWSER_CANDIDATE.md) to obtain a reviewed bundle
and its manifest SHA-256. From `apps/demo`, supply both values at startup.

```powershell
node scripts/local.mjs --candidate-root="$bundle" --candidate-sha256="$pin"
```

Open **Model settings** and check **Compare with Dense + Attention v2 (experimental)**. Start the
camera. Compare the primary and experimental guesses for the same gesture under **Last prediction**.
**Compare all original models** independently adds the other originals. Stop the camera and clear
the v2 checkbox to return to the originals. If setup fails in the browser, choose **Use original
models**, then start the camera again. If the launcher refuses the private files, run `npm run demo`
without the two flags. The guided test and saved-attempt tools keep their original models.

### Preprocessing compatibility

The three installed models use the original v1 transform. The worker checks the required plan for
every model before loading it, including peers in comparison mode. Each diagnostics download
identifies the plan used for its clips. The experimental model has the same input shape but requires
corrected v2 features. The worker computes both tensors separately from the raw frames.

See the [shared desktop plans](../../packages/contracts/desktop/README.md) for the transform order
and Python checks. Run `npm test -- desktopPreprocessing` in this directory to check both versions
against the same synthetic fixtures.

### Prepare the private exports

From the repository root, run the command for each available original `sign_model_best.keras`
checkpoint. Use Python 3.12 with h5py 3.14.0, NumPy 2.5.2, ONNX 1.22.0 and ONNX Runtime 1.29.0.

```sh
python tools/export_desktop_dense.py "<run-000459-checkpoint>"
python tools/export_desktop_tcn.py "<run-000439-checkpoint>"
python tools/export_desktop_lstm.py "<run-000417-checkpoint>"
```

Each script authenticates the original archive, rebuilds the inference graph, compares 32 synthetic
inputs against an independent NumPy calculation and verifies the reviewed export digest. The
launcher rejects mismatched exports. Keep all weights private and restart after installing a model.

For offline setup supply `hand_landmarker.task`. If the default location is empty the launcher can
fetch it from the
[pinned source](../../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json). To choose other
directories use `SIGNLAB_COMPARISON_ROOT` and `SIGNLAB_TASK_ROOT`, or run from `apps/demo` with
explicit paths. Paths may be absolute or relative to `apps/demo`.

```sh
npm run demo -- --comparison-root="<export-directory>" --task-root="<task-directory>"
```

## Guided accuracy test

With the local models installed, choose **Evaluation** → **Guided Recognition Test** and **Start
camera**. Frame one signing hand in the mirrored preview. Choose **Begin test** and keep the tab
visible. Every installed desktop classifier sees the same detected clip, regardless of the selection
in **Live Recognition**.

- Leave **Advance automatically** checked for a hands-free test of about six minutes. Landmark
  review is off by default. Check **Review gestures after the test** to inspect attempts afterward.
- Uncheck **Advance automatically** before starting to pause and review every prompt. This enables
  in-memory hand coordinates. Each prompt gets one second to settle, then recognition pauses with
  the camera preview still on. Review time is excluded from processed FPS.

During the test, use **Advance automatically** below the progress bar to change pace. Unchecking it
pauses after the current prompt without restarting the timer or changing scores. While paused,
**Continue** advances one prompt. Checking the box starts the next prompt immediately and keeps the
test moving. Choose **View results** after the last manual check.

Switching pace during the test preserves your review setting. If you started with scores only,
select **Review remaining prompts** at a pause to keep hand coordinates from the next prompt onward.
Earlier scores still count. Review and downloads use the original prompt numbers.

Each of ten rounds shuffles Hello, No, Please, Thank you and Yes. Wait through two seconds of
preparation, then sign once when **Sign now** appears. Return to rest within four seconds. Each
round ends with a four-second no-sign check, alternating between rest and ordinary movement. Follow
each prompt once even if the last guess was wrong. **End test** stops early and scores finished
prompts. Hiding the tab stops the camera. Leaving the page clears the test.

In **Models in this test**, **Last prediction** follows each new prediction. **Current sign** shows
the first scored label for each model and whether it matched the requested sign. It clears for the
next prompt. A missed prompt stays in the denominator. Additional predictions count as extras. A
prediction during a no-sign check is a false activation. Each gesture belongs to the window
containing the first frame kept by the detector, even if its prediction arrives later. Preparation
movements are excluded. A one-second pause after the final check allows the last result to appear.
The prompts assume the signer followed the instructions. Use
[approved annotated replay](../../docs/EVALUATION.md) to measure actual sign boundaries.

**Download summary** saves aggregate counts, per-sign confusions, control durations, processed FPS,
frame loss and estimated finalization-to-display delay as JSON. Timing includes all models running
together. A missing camera frame counter makes the loss total unknown. The summary excludes frames,
landmarks, device identifiers and individual attempts. Keep summaries private.

Run `npm run test:local` for a short offline integration check. Add `-- --full-accuracy` to exercise
all 60 windows at normal speed with the same synthetic motion for every sign. These checks verify
scoring and camera shutdown. They cannot determine a model's live accuracy.

### Review a missed or incorrect gesture

Use manual review to pause between prompts, or enable review before starting an automatic test. The
**Attempt** list includes completed signs, misses and no-sign checks. **Previous attempt** and
**Next attempt** change the displayed evidence without changing the score. When paused, **Current
sign** continues to show the prompt you just finished.

- Use **Jump to event** or the slider's arrow keys to step through the movement. Shading marks
  retained observations. A gap in the motion line means the detector had no motion comparison.
  **Hand landmarks** shows all 21 normalized XYZ points. The drawing mirrors the preview, while the
  table shows the coordinates the detector received.
- Check the clip start, last retained frame and finalization separately. Losing sight of a hand can
  end a sign without adding samples. Look for a reset, short clip, unfinished motion, or a clip that
  began outside the prompt before interpreting a miss as a classification error.
- Compare each model's label and score for the same clip. A reply that never reached the screen is
  marked **unpresented**. Scores describe the model's guess and do not certify correctness.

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

### Test different start and end frames

1. For a blind review, check **Hide predictions until review** before **Begin test**. This enables
   gesture review, hides the live guesses and starts with the tracked part of each prompt. For a
   regular review, the markers start at the first presented clip when all its inputs are available.
   A missed sign can still have enough tracked frames to rescore.
2. Pause between prompts or finish the test. In **Attempt review**, move the frame slider with the
   arrow keys. Choose **Set start** and **Set end** or press **I** and **O** with the slider
   focused. Both endpoints count. **Reset range** restores the initial markers without changing a
   saved score.
3. Choose **Save and compare** for a blind review or **Rescore selection** for a regular review.
   Play or scrub both clips on the original timeline. The predictions table keeps the first blind
   selection separate from later edits. **Reveal original without saving** skips the blind review
   for one attempt. **Reveal all results** unlocks the summary and downloads for the entire test.
   Once you see a result, further changes to that attempt count as exploratory.
4. **Discard review** removes the edited scores and boundaries for one attempt. **Discard
   diagnostics** on the results screen clears the underlying samples and all reviews. The original
   summary and diagnostic files keep the live scores. Edited ranges and individual reviewed
   predictions stay in this tab.

Choose visible hands at both ends, at least ten tracked frames, and at least one tracked frame
inside the prompt. A tracking reset or a gap over 100 ms between frames or observations blocks
scoring. Brief interior hand losses are skipped. Missing observations are never filled in. The
comparison reuses the verified inference worker and the original desktop v1 preprocessing,
resampling, labels, decision rules and installed weights (Dense #459, TCN #439 and LSTM #417). Only
the interval changes. Finishing stops the camera and tracker immediately. A session with recorded
attempts keeps its inference worker until discard, exit or a new test. No model is downloaded again,
trained or updated during review.

Run `npm test -- boundary reviewInference ClipComparison Accuracy` for synthetic marker, failure,
privacy and cleanup cases. Run `npm run test:local -- --manual` to check two gestures in one prompt,
a miss in the next, pause and resume, navigation and both private downloads. This offline browser
check requires identical labels and confidence values for the original ten-frame sweep before and
after camera shutdown. Use `npm run test:local -- --diagnostics` for the paired 30 FPS check or
`npm run test:local -- --full-accuracy --diagnostics` for a full automatic review session. These use
generated input and require the local assets described above.

### Compare automatic and reviewed recognition

For a private guided run, start the local demo with the three verified desktop models. In **Guided
Recognition Test**, turn on **Hide predictions until review** and turn off **Advance
automatically**. Sign once per prompt. Mark where the movement actually started and ended, then
choose **Save and compare** before seeing the prediction. Include the rest and movement checks. If
you cannot select a valid interval, reveal the original and continue. Record difficult attempts too.

After the test, finish reviewing or explicitly reveal the remaining results. **Error Analysis**
compares the original and reviewed scores by model. Select a sign to narrow the comparison. A
partial test is useful for checking the workflow. For development evidence, complete all rounds,
inspect exclusions and control durations, and repeat the run before drawing conclusions.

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

Run `npm test -- pairedAnalysis RecognitionAnalysis reviewIdentity observationQuality` for known
counts, exclusion, privacy and accessibility checks. With local assets installed,
`npm run test:local -- --paired` runs a synthetic guided session offline, including a missed
gesture, a first blind save after camera shutdown, an exploratory edit, download and discard.
Synthetic results verify the calculation only.

### Replay saved gestures

After setup, open **Evaluation** → **Re-evaluate Saved Attempts**. The page loads all installed
desktop classifiers from the local launcher and verifies the model files before enabling
**Diagnostic JSON**. Choose a single attempt or full guided diagnostic download (up to 64 MiB). The
camera stays off. Import, comparison and discard work offline. The worker closes after scoring.
**Discard replay** or leaving the page clears the results. The original download stays on disk.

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
  stay separate from [sealed evaluation](../../docs/EVALUATION.md). Share only generated examples or
  reviewed aggregates.

Run `npm test -- diagnostic Replay desktopPreprocessing` for synthetic inputs, including v2 feature
parity without v2 weights. With the research services stopped, run `npm run test:local -- --manual`
to replay both generated downloads in offline Chromium. The test compares each installed model's
labels and scores, checks the extra prediction and miss, and requires zero requests through discard.

For [paired wrist-centering experiments](../../docs/CENTERING.md), run
`node benchmark/pairedReplay.mjs --synthetic --output=<new-private-file.json>` with all three
verified exports installed. For an approved guided session, replace `--synthetic` with
`--development=<diagnostic.json>`. The output contains landmarks and must stay outside Git. Run
`npm run test:staging` for synthetic checks of the bridge without any model files.

### Benchmark gesture boundaries offline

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

- The benchmark merges overlapping context, preserves gaps and resets, and recomputes motion from
  XYZ in source order. It checks original boundaries, retained inputs and every visible prediction,
  including extras, to the same tolerance as saved-attempt comparison. A mismatch or no verifiable
  prediction stops the sweep. A truncated window, insufficient history, unfinished movement or
  unknown visibility can exclude a prompt. Inspect **Recording quality and exclusions** before
  comparing results.
- [Sweep v1](resources/boundary-sweep-v1.json) varies one rule at a time. It tests three earlier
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

Run `npm test -- boundary Replay diagnosticExport` for synthetic interrupted and consecutive
gestures, incomplete windows, controls, parity failures and aggregate privacy checks.

## Recognition under load

Tracking continues while a sign is being classified. The landmark worker accepts one active frame
and one replaceable pending frame. The classifier accepts one decision at a time. If a second event
finishes before a response arrives, the demo asks you to repeat the sign and suppresses the
superseded response. A gap over 100 ms interrupts active tracking. Normal hand withdrawal can still
end a sign.

The [fallback policy](resources/live-overload-v1.json) leaves the camera rate, resolution, model and
detector settings unchanged. It limits landmark history to the detector window and 528 frames. A
reply older than 450 ms from submission on either the processing or media clock is withheld. This
safety limit is separate from the stricter p95 presentation targets. After one second of steady
input or a fresh classification the warning clears. If a classifier stalls for two seconds, the
camera stops. Choose **Retry setup** and start the camera again.

During recognition, **Speak recognized signs on this device** uses a local English voice when
available. Speech starts off, skips uncertain signs and stops when the session ends.

The synthetic replay tests for [#16](https://github.com/peterbucci/signlab-platform/issues/16)
retain both signs with identical boundaries during a 380 ms classification. At 520 ms the first
decision expires, a retry appears and the second sign remains intact. Simulated 150 and 250 ms
stalls during onset, motion or settling each cost one sign and prompt a retry. These results
describe the scripted workload only. Real signing still needs annotated evaluation.

## Verify from `apps/demo`

Run the public checks in order. The browser tests use Playwright Chromium and a generated camera.

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run test:staging
npm run build
npx playwright install chromium
npm run test:browser
npm run test:presentation
npm run test:sessions
```

The presentation check uses a generated camera and an empty model directory. It exercises keyboard
order, focus, reduced motion, contrast and layout at 320, 568, 768 and 1,280 CSS pixels. It also
checks desktop reflow at the equivalent of 200% zoom. To save synthetic screenshots at the smallest
and largest widths, run `node browser/presentation.mjs --evidence=<new-folder>` with a new directory
outside the checkout. This command never selects a physical camera.

Run these checks with Studio, the API, job workers and database stopped.

- **Staging and build** check that the visitor output excludes private code and assets. The negative
  tests include a synthetic forbidden file.
- **Browser** visits all six built routes, goes offline, tries touch playback, checks the old
  example bookmark and attempts direct links to local tools. Expect no camera requests, workers or
  unexpected network calls. A separate local preview checks permission denial, retry, stop and
  navigation.
- **Record & Annotate** uses synthetic video and a simulated folder picker. It also runs the Python
  3.10+ audit on a short, deliberately incomplete sample.

With the private assets available, also run the following check.

```sh
npm run test:local -- --comparison-root="<export-directory>" --task-root="<task-directory>"
```

This starts a temporary server and exercises tamper rejection, worker cleanup and network isolation.
MediaPipe processes generated frames. A synthetic landmark sweep checks the live detector, each
installed model, its displayed score and the comparison output. Use
`npm run test:local -- --canvas=chromium` for a canvas source. Assess real gesture accuracy and
latency separately using the [performance protocol](../../docs/PERFORMANCE.md).

### Stress worker scheduling

With the same local assets in the default directories or set through the environment variables
above, run `node browser/scheduling.mjs`. This Chromium check uses the real workers with synthetic
pixels and controlled timestamps. It repeats 24 callbacks at 30 FPS, first idle and then toggling
the React mirror control on every callback. Holding each initial worker reply for a burst of six
inputs forces eight processed and sixteen replaced frames per pass. The check also stops with both
slots full, restarts and delivers a stale reply. Worker time excludes the injected delay. The
transport estimate includes it. Use these counts to verify scheduling only.

## Replay a delayed recognition session

From `apps/demo`, run `node benchmark/replay.mjs` for the JSON report. Run
`npm test -- src/performance/controlledReplay.test.ts src/performance/replayScoring.test.ts` to
check the expected outcomes. These commands use no camera, media files or model weights.

Each of the 19 historical reference trials goes through the landmark queue, reference detector,
decision policy and session. A virtual clock delivers scripted hand landmarks and completion times.
Fixed scores derived from hand position stand in for the neural network. Compare each trial with its
unloaded counterpart on the identical media timeline. This measures scheduling effects only. The
separate browser benchmark exercises vision and rendering.

The [#15](https://github.com/peterbucci/signlab-platform/issues/15) baseline exposed two failures. A
380 ms classification of the first sign discarded one outstanding landmark reply and seven new
frames. The session missed the second sign. A 150 ms stall at onset produced a late unmatched
prediction. The tests also exercise seeded jitter, occlusion, dropped frames, the 100 and 101 ms gap
boundary and stalls at onset, during motion and while settling.

### Score timed events

`scoreReplay(session, trial, reference?)` in [replayScoring.ts](src/performance/replayScoring.ts)
implements the [matching protocol](../../docs/PERFORMANCE.md#verify-detection-under-load). Use one
approved development session at a time. Annotation intervals are half-open, in absolute media
microseconds. The scorer subtracts `sourceStartUs`. Pass original frame timestamps in
`sourceTimesUs`, relative to the start of the file before simulated losses. Never reset the origin
to the first frame received after startup. An increasing webcam clock alone cannot prove that
playback has not looped.

The scorer rejects repeated, reversed and out-of-range timestamps. Check `coverage.complete` before
using any result. Truncation and interior gaps leave all annotations in the denominator. Use the
same clock for decision boundaries and optional presentation estimates. Missing times stay missing.
Only accepted targets can match. The false activation rate uses unmatched, nonduplicate targets
whose midpoint falls inside a known inactive or other interval. The rate is unavailable for
incomplete playback or zero negative duration. The paired agreement fraction requires the same label
and both boundaries within one frame of the unloaded prediction. Only publish reviewed aggregates.
Keep session identities, recordings and traces private.

### Measure a reviewed development session

Run `node benchmark/annotated.mjs <development-manifest> <zero-based-session-index>` with Python
3.10+ on the path. This first runs the [offline review checks](../../docs/EVALUATION.md). A
development session can be evaluated before the corpus meets the coverage target. The file is read
locally after worker setup. The benchmark supplies 640 × 480 Y4M frames once at their native rate
through the same capture, tracking, classification and presentation code as live mode. The synthetic
preview is a placeholder. Missing callbacks are skipped on the original timeline. Incomplete
coverage, no decisions or missing presentations cannot establish release readiness. Only the
aggregate pass and score leave the page. Never publish unreviewed reports.

### Compare a recording across installed models

Run `node benchmark/annotated.mjs <development-manifest> 0 --models` to evaluate the same approved
recording with each primary in isolation. Each pass starts fresh, so frame delivery can differ.
Inspect coverage alongside misses, false activations, abstentions and latency. This development
report cannot qualify a release. Use the live comparison checkbox when identical detected frame
sequences are required. Use `--model=desktop-tcn --paired` for a paired run of one model. Omit both
flags when using `--models`. Supply one native rate per manifest. Use 30 FPS for desktop
qualification. Historical 20 FPS sessions remain separate and are never upsampled.

## Measure camera performance

Run `npm run --silent benchmark:reference -- --pairs=1 --seconds=3` for a quick check of the default
model. Add `--model=desktop-tcn` or `--model=desktop-lstm` to test another export. Use
`npm run --silent benchmark:compare -- --pairs=1 --seconds=3` to run each model separately. The
[benchmark guide](../../docs/PERFORMANCE.md) covers the generated 30 FPS camera, optional approved
video and separate synthetic classifier timings. Ordinary demo builds leave performance tracing
disabled.
