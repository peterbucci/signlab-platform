# Train a saved Studio configuration

This is development training for #27. The numerical fixture exercises the stack and
reproducibility. It measures no real sign recognition performance. Training-time
validation selects a checkpoint. It is distinct from independent evaluation and camera
testing. The sealed set is outside this workflow.

## Start from the repository root

Use Python 3.10+ and Docker Compose v2 with Linux containers. Run these commands in
the Docker Desktop user's terminal. On Windows an engine pipe permission failure
blocks Compose. Check `docker context show` and `docker info` in that terminal.
Keep existing credentials and named volumes. No reset or re-import of private files
is needed. See [the stack guide](STACK.md).

```powershell
docker info
python tools/studio.py
python tools/studio.py prepare-fixtures
python tools/studio.py pair
```

1. Open [Datasets](http://127.0.0.1:5180/#datasets), pair locally and register **Five
   signs development** once. Create a named experiment, select this version and
   **Hands**, save the revision and **Register landmarks**. The generated route
   registers 21 raw streams without video.
2. In [Prepare](PREPARE.md), choose **A · Corrected desktop v2** and click **Build features**.
   Confirm 15 train, 5 validation and 1 excluded. The split, eligibility and ordering
   are frozen. The processed tensor is 20 × 30 × 126 float32 values.
3. [Open Model](MODEL_STAGE.md), choose Dense + Attention 459, set the limit to 12
   epochs, enter `42, 43, 44` and save. This is the original attention architecture.
   Genuine Mamba remains a different family. Existing presets and parameter counts
   are unchanged. A saved version contains a configuration and no learned weights.
4. **Continue to Train**. In **Training setup**, check the saved configuration,
   epoch limit, seeds and run count. Expand **Training settings** for optimizer
   and early stopping details. Check **Training data** for the dataset, example
   counts and signs. **Experiment actions → Data lineage → Input lineage** shows
   the processed dataset and grouped split identifiers. Choose **Start training**
   in the header once. Inspecting a past run leaves the next training setup unchanged.
   Pick a run to
   inspect completed epochs, loss and accuracy curves, the numerical history,
   attempts and Jobs & lineage. Refresh or reconnect to recover persisted evidence.
   On a terminal run expand **Checkpoint and run lineage** for IDs and hashes.
   Training may stop before the epoch cap. A short final progress bar can be a
   successful early stop.
5. Use **Repeat seed 42** for an intentional new run. Duplicate the experiment with
   the same inputs and save GRU with seed 7 for a second graph. Verify processed ID,
   tensor digest, order and split are unchanged. No earlier stages must run.
6. To exercise recovery, follow [Recover a training job](how-to/monitor-and-recover-jobs.md#recover-a-training-job).

After training, [Evaluate and Register](STUDIO_EVALUATION.md) the frozen checkpoint.

Look up the [submission, data checks and tolerances](reference/studio-train.md), or
[run the browser rehearsal](how-to/run-checks.md#add-the-browser-checks).
