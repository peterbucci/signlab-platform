# Explore the study results

Studio bundles the reviewed scores of three finished studies. You can browse them without the private
stack. These studies are not in the sidebar, so open them by link.

From `apps/studio`, run `npm ci` and `npm run dev`. With the private stack already running, skip this.
Both use port 5180.

## Compare classifiers

Open [Results](http://127.0.0.1:5180/#results). Start with **Please** under **By sign**, then open
**Confusion** to see how often each model predicted **Thank you** instead.

The [single-hand study](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-results.md) compares seven fresh classifiers
trained three times each. Select up to four models, or leave one checked to inspect it alone. On a
narrow screen, use **Edit models**. Bookmark the comparison to keep the model selection, panel, seed
and matrix settings. All models used the same clips, split, labels and feature plan.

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

## Compare landmark inputs

Open [Landmark study](http://127.0.0.1:5180/#landmarks) to see what
happened when the same classifier could also track the wrist.

The [landmark report](https://github.com/peterbucci/signlab-research/blob/main/studies/landmarks-results.md) explains the decision for the next
study.

- **Matched clips** includes the 693 clips all three plans can score.
- **Full set** adds one Yes clip and counts missing input as a miss.
- Expand coverage to see how many clips each plan could use.
- Bookmark a comparison to save the pair and clip selection.

## Compare models and inputs

Open [Models × inputs](http://127.0.0.1:5180/#grid) to see how each model ranks with the hand alone,
the wrist path in the camera frame or the wrist path relative to the shoulders.

1. Select a score. The filled cell shows the selection and the outlined cell shows its reference.
2. Use **Compare with** to keep the model or the input fixed. The comparison counts errors fixed and
   introduced on the same clips with matching seeds. Selecting the reference reverses the pair.
3. Switch between **Matched clips** and **Full set**. Expand **Confusions and misses** to see wrong
   predictions separately from missing inputs. Bookmark the comparison to keep both choices and the
   clip set.

The [study report](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-results.md) explains the selection rule
and shared CPU timing. Studio loads only the reviewed development aggregate for this study when you
open the view.

## Recheck the snapshots

If you have the original study files, check the bundled scores from the repository root with Python
3.10 or newer. Set `$study` to the study folder. The first command checks the classifier study and the
second checks the landmark study.

```powershell
python -B tools/studio_results.py --study $study --check
python -B tools/studio_landmarks.py --study $study --check
```

Omit `--check` from the first command to regenerate the three reports in `apps/studio/resources`.
The exporter verifies the exact study files and run grid, reconstructs counts locally, and checks
the saved epochs and aggregate totals. It accepts only this reviewed study. Keep the source records,
per-clip predictions, weights and logs outside the checkout.

See the [classifier protocol](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-protocol.md) and the
[landmark report commands](https://github.com/peterbucci/signlab-research/blob/main/studies/landmarks-protocol.md#repeat-locally) to repeat either study.
