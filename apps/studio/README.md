# SignLab Studio

For Studio with FastAPI, PostgreSQL and both workers, run `python tools/studio.py` from the
repository root. See [stack verification](../../docs/STACK.md). The Local recognition link uses the
separate [camera launcher](../demo/README.md) at its default port 4176.

Follow the [complete generated experiment walkthrough](../../docs/STUDIO_EVALUATION.md) for a
private run, independent report and comparable duplicate.

## Standalone editor and reviewed studies

Use this option only for frontend work. It shares port 5180 with the full stack and cannot run
pipeline jobs alone. Open `apps/studio` with Node 24.20.0 and npm 11.19.0.

```sh
npm ci
npm run dev
```

Visit [http://127.0.0.1:5180](http://127.0.0.1:5180). After installation, editing and preview
inspection work offline. The browser loads no ML runtime and sends no recordings or landmarks.

## Experiments and Datasets

The [workspace rehearsal](../../docs/INTAKE.md) uses generated fixtures. Run
`python tools/studio.py fixtures`, then `python tools/studio.py pair` and open
[Experiments](http://127.0.0.1:5180/#experiments). Install the pinned MediaPipe tasks with
`python tools/studio.py tasks` before extracting video. For [Prepare](../../docs/PREPARE.md), use
`python tools/studio.py prepare-fixtures` and register **Five signs development**. The worker builds
verified features from a reviewed grouped split. [Open Model](../../docs/MODEL_STAGE.md) on a
corrected v2 build to configure one of seven graphs and save a version.
[Open Train](../../docs/TRAIN.md) to queue seeds, inspect epoch history and trace a verified private
checkpoint. Open [Evaluate](../../docs/STUDIO_EVALUATION.md) from the run for generated independent
reports. Release approval remains separate.

## Jobs & lineage

Use the full stack and run `python tools/studio.py pair` in an interactive terminal.
[Connect Studio](http://127.0.0.1:5180/#jobs) and choose **Run synthetic check**.
[Monitoring and verification](../../docs/MONITOR.md) explains real worker progress, reconnection,
the offline shell and the isolated Playwright check. Vite alone cannot reach the private services.
The same monitor follows raw registration and MediaPipe jobs.

## Compare model results

Open [Results](http://127.0.0.1:5180/#results) from the Studio header. Switch back to **Feature
plans** to resume an unsaved draft in the same tab. Reloading the page drops unsaved edits.

The [single-hand study](../../docs/ARCHITECTURE_RESULTS.md) compares seven fresh classifiers trained
three times each. Select up to four models, or leave one checked to inspect it alone. On a narrow
screen, use **Edit models**. Bookmark the comparison to keep the model selection, panel, seed and
matrix settings. All models used the same clips, split, labels and feature plan.

- **By sign** compares recall. For example, Mamba improved on Please but lost ground to Dense on the
  other four signs. Open **Why keep Dense + Attention?** for the decision rule.
- **Confusion** shows true signs down the left and predictions across the top. Switch from counts to
  percentages within each true sign or predicted sign. All seeds pool three predictions per clip.
- **Seeds** pairs each run with the Dense reference trained from the same random seed. Each seed
  changes the starting weights and training order. The split stays fixed.
- **Training** plots accuracy or loss over time. Select a seed, zoom in or move the epoch slider
  with the arrow keys. Circles mark the checkpoints chosen by validation accuracy.
- **Performance** compares warmed CPU calls. Expand a model to see training time, peak memory and
  checkpoint size. **Replay** shows a separate, previously inspected session with fixed detection
  boundaries. Neither view measures live browser performance.

### Compare landmark inputs

Open [Landmark study](http://127.0.0.1:5180/#landmarks) to compare the wrist paths.

The [landmark report](../../docs/LANDMARK_RESULTS.md) explains the decision for the next study.

- **Matched clips** includes the 693 clips all three plans can score.
- **Full set** adds one Yes clip and counts missing input as a miss.
- Expand coverage to see how many clips each plan could use.
- Bookmark a comparison to save the pair and clip selection.

To verify this snapshot, run the [worker report](../../docs/LANDMARK_STUDY.md#repeat-locally).

From the repository root, check the original aggregate with Python 3.10 or newer.

```powershell
python -B tools/studio_landmarks.py --study $study --check
```

### Compare models across all three inputs

Open [Models × inputs](http://127.0.0.1:5180/#grid) to see how each model ranks with the hand alone,
the wrist path in the camera frame or the wrist path relative to the shoulders.

1. Select a score. The filled cell shows the selection and the outlined cell shows its reference.
2. Use **Compare with** to keep the model or the input fixed. The comparison counts errors fixed and
   introduced on the same clips with matching seeds. Selecting the reference reverses the pair.
3. Switch between **Matched clips** and **Full set**. Expand **Confusions and misses** to see wrong
   predictions separately from missing inputs. Bookmark the comparison to keep both choices and the
   clip set.

The [study report](../../docs/CROSS_RESULTS.md) explains the selection rule and shared CPU timing.
Studio loads only the reviewed development aggregate for this study when you open the view.

### Recheck the architecture snapshot

Studio loads a reviewed aggregate snapshot of [#99](../../docs/ARCHITECTURE_COMPARISON.md). It needs
no private files, Python or API. The normal build loads the results summary on navigation and
requests the curve and confusion chunks only when opened. Training controls, the historical catalog
and other studies remain separate.

The operator with the original study can check the export from the repository root with Python
3.10+.

```powershell
python -B tools/studio_results.py --study $study --check
```

Omit `--check` to regenerate the three reports in `apps/studio/resources`. The exporter verifies the
exact study files and run grid, reconstructs counts locally, and checks the saved epochs and
aggregate totals. It accepts only this reviewed study. Keep the source records, per-clip
predictions, weights and logs outside the checkout.

## Try a plan

1. Start with **A** for corrected desktop v2 or **v1** for live desktop v1. For a wrist trajectory
   relative to the shoulders, choose **A-body**. Clone a preset or saved version and name the draft.
2. Add, change or move groups. For a custom position group, append landmarks from the selector or
   edit the comma-separated list. Open **Model input** to inspect streams, timing, channel order,
   mask requirements and the SHA-256 fingerprint. Changing just the name preserves the digest.
3. **Save version** appends a snapshot to this browser's local storage. Version numbers follow save
   order across all plans. **Archive** and **Restore** change visibility in the picker. Edits only
   affect the draft until saved. Clearing site data removes local history.
4. **Export plan JSON** writes the expanded recipe without its local name or version number. Follow
   the [feature plan guide](../../docs/FEATURE_PLANS.md) to run the worker on an authorized sample.
   Save the preview JSON and choose it under **Worker preview** to check shapes, counts, excluded
   clips and estimated storage. Run the batch from the worker after review.

Studio compares each preview against the current plan digest, ordered channels, streams, shape,
counts and size estimate. This checks consistency. Use output from your own trusted worker for the
sample's provenance and permissions. Studio keeps preview data in memory and drops it when you
change the recipe. The worker verifies input access, model requirements and cache identity.

## Checks

Run these commands from `apps/studio`. The browser test serves the built app on loopback.

```sh
npm ci
npm run format:check
npm run lint
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:browser
```

Vitest compares every preset with
[generated Python layouts](../../packages/contracts/features/layouts.json) and exercises invalid
geometry, preview mismatches and version history. The Chromium test checks export, preview import,
persistence, mobile width and accessibility using synthetic counts. The results tests reconcile all
21 runs and 469 epochs. Chromium also checks keyboard controls, narrow screens, refresh, draft
preservation, hidden network requests and switching panels during a delayed chart load.
