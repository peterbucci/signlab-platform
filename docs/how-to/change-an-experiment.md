# Change and compare experiments

Try another plan, model or seed in Studio without losing earlier results. These steps continue from
[your first Studio experiment](../tutorials/first-studio-experiment.md) and use the same generated
dataset. Saved versions and finished runs never change.

## Preview a clip before building

A preview is optional. **Build features** checks every eligible clip on its own.

1. In Prepare, expand **Preview transformations** and choose **Hello · Clip 1 · 20 frames** under
   **Sign example**.
2. Choose **Run preview**. The progress bar counts all examples checked by the worker. Use **View job**
   for the full activity log.
3. Read the input frames, output time steps, features per step and percentage of valid values. Hover
   over or focus a percentage for exact counts. This clip has shape 30 × 126 and 3,780 valid values.
4. Expand **Processing stages** for the shapes in between.

The estimate beside **Build features** covers all eligible examples: the split, exclusions and
approximate storage. The generated dataset has 16 training and 5 validation clips. One training clip has
seven frames and is too short, so 15 and 5 qualify. Their unmasked float32 batch takes 302,400 bytes.

## Build again or switch plans

- **Build directly.** **Build features** checks all eligible clips without queuing a preview, so a short
  preview clip cannot block it. **Dataset prepared** shows the training, validation and exclusion counts.
- **Build again.** **Repeat build** checks the cache and the bytes. The job gets a new receipt and keeps
  the same processed UUID.
- **Switch plans.** Choose **v1 · Historical live v1** and build. The shape and split stay the same. The
  plan and output IDs change, and the earlier version stays available through its job and dataset.
- **Find earlier work.** **Preparation history** lists previews and builds. Expand a row for the job,
  feature plan fingerprint and recorded output. **Experiment actions → Data lineage** shows the selected
  extraction IDs and current build.

A newer preview needs another build before you open Model, even when the plan is unchanged. After a v1
build, Model explains why a 30 × 126 array can still be incompatible. Rebuild A to return to that input.
A pending preview, failure or missing file never silently selects an older build.

## Try another model

1. In Model, check the dataset name, prepared example counts and signs under **Training data**. Expand
   **Technical details** for preprocessing, input shape, normalization, the processed dataset ID and
   feature order.
2. Pick a model under **Model architecture**. The description explains how it recognizes a sign. See
   [supported graphs and schedules](../reference/studio-model.md#supported-graphs-and-schedules) for
   layer details.
3. To change the graph, open **Edit architecture**. Try Transformer with three attention heads and width
   64. The form shows an inline error. Use **Reset to defaults** to recover. For Mamba, change the state
   size under **Memory**.
4. Under **Training settings**, choose the epoch limit and enter one or more seeds, such as `42, 43, 44`.
   **Additional training settings** shows the fixed values.
5. Choose **Save configuration**. It keeps the architecture and training settings with the prepared
   dataset. Each version has its own ID and SHA-256, listed under **Experiment actions → Data lineage →
   Model configuration**. **Input lineage** there has the preparation job, split and artifact IDs.

### Reuse a saved configuration

Under **Model configurations**, choose **New configuration** to start from
defaults or **Select** to load a version’s settings. If those settings already
exist for the current prepared dataset, Studio automatically selects that saved
version and enables **Continue to Train**. Studio remembers the saved selection
for this experiment revision in the current tab.

Otherwise, selecting a version from another dataset opens an editable **Draft
from version** with its architecture, epoch limit and seeds. Choose **Save
configuration** before training. Studio rechecks the current build before saving
a new version. Selecting a version never copies weights, starts a run or writes
a configuration. Reloading discards unsaved edits. Earlier versions and results
remain unchanged. Incompatible inputs stay read-only until corrected in Prepare.

**Experiment actions → Data lineage → Compare datasets** compares the originally
selected version’s build with the current build using recent Prepare history. If
either record is unavailable, Studio links to the jobs and skips the comparison.

## Train several seeds

1. In **Training setup**, check the saved configuration, epoch limit, seeds and run count. Expand
   **Training settings** for optimizer and early stopping details. Check **Training data** for the dataset,
   example counts and signs. **Experiment actions → Data lineage → Input lineage** shows the processed
   dataset and grouped split IDs.
2. Choose **Start training** once. Each seed gets its own run.
3. Pick a run to inspect completed epochs, loss and accuracy curves, the numerical history, attempts and
   Jobs & lineage. This leaves the next training setup unchanged. Refresh or reconnect to recover saved
   progress.
4. On a finished run, expand **Checkpoint and run lineage** for IDs and hashes.

Training may stop before the epoch limit. A short final progress bar can be a successful early stop.

Use **Repeat seed 42** for an intentional new run. To cancel or retry, follow
[Recover a training job](monitor-and-recover-jobs.md#recover-a-training-job).

## Duplicate an experiment

Open **Experiment overview → Experiment actions → Duplicate**, enter a name and choose **Create copy**.

- With unchanged source and streams, the copy keeps the verified stream IDs, preparation history and
  compatible model versions from the time of copying. No extraction or build runs again.
- Later jobs stay with the experiment that started them. The original is unchanged.
- Changing the source or streams needs a new build.
- Changing only the model reuses the prepared data. For example, save GRU with seed 7 and check that the
  processed ID, tensor digest, order and split match the original.

## Compare results

- On **Evaluate**, use **Compare saved reports**. Only reports with the same protocol, training split,
  scorer and tensors appear, so a report on **generated-b** cannot be paired with one on
  **generated-a**.
- **Export generated aggregates** downloads the scores without file paths, model bytes, experiment
  names, sample details or tokens.
- **Compare** in the sidebar shows saved reports across experiments.
