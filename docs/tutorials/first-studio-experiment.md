# Run your first Studio experiment

In this lesson you take one experiment through all seven Studio stages: Dataset, Extract, Prepare,
Model, Train, Evaluate and Register. Every input is generated, so you need no camera, video or
private data. The scores show that the pipeline works. They say nothing about recognizing real signs.

## Before you start

[Start the private stack](../how-to/run-the-private-stack.md) from the repository root and keep that
terminal open. In it, create the generated dataset and get a five-minute pairing code.

```powershell
python tools/studio.py prepare-fixtures
python tools/studio.py pair
```

Keep the code out of logs and screenshots. Run `pair` again if it expires. The similarly named
`fixtures` command creates examples that can only be extracted, so it does not work here.

## 1. Dataset

1. Open [Datasets](http://127.0.0.1:5180/#datasets). Paste the code into **Pairing code** and choose
   **Connect Studio**.
2. Select **Five signs development**. It is marked **Awaiting review** and has 21 eligible examples.
   Choose **Register raw version**.
3. Open **Experiments**, choose **New experiment**, enter a name and choose **Create experiment**.
4. Under **Dataset version**, select **Five signs development**. Choose **Save and continue**.

## 2. Extract

Keep **Hands** selected and choose **Register landmarks**. Wait for **Hands · 21 streams**. The dataset
already contains hand coordinates, so the worker checks and stores them without running a detector.

## 3. Prepare

Choose **Continue to Prepare**. Keep **A · Corrected desktop v2** and choose **Build features**. When you
see **Dataset prepared**, check the counts: 15 training, 5 validation and 1 excluded. The excluded clip
has only seven frames, which is too short.

## 4. Model

Choose **Continue to Model**. Keep Dense + Attention. Under **Training settings**, set **Epoch limit** to
12 and **Seeds** to `42`. Choose **Save configuration** and wait for **Saved version 1**.

A configuration holds settings only. It contains no learned weights.

## 5. Train

Choose **Continue to Train**, then **Start training** once. The curves fill in as epochs finish. You can
refresh the page or close the tab. The job keeps running and the history comes back.

Wait for **Checkpoint registered**. Training can stop before epoch 12 when validation accuracy stops
improving. That is a normal finish.

## 6. Evaluate

1. Choose **Continue to Evaluate**. Keep the registered checkpoint and **generated-a**, which has four
   groups the model has never seen.
2. Check **Approve this generated independent protocol** and choose **Freeze and evaluate**.
3. Wait for **Independent report**. Its confusion matrix covers 20 recordings, four for each sign.

## 7. Register

The report registers automatically. Expand **Report and checkpoint lineage** to see the IDs that link it
to the run, features and dataset. Refresh the page and check that the same report opens. Registration
does not approve the model for camera use or sharing.

## Try one change

Change the random seed and see what gets reused.

1. Open **Experiment overview**, then **Experiment actions → Duplicate**. Enter a new name and choose
   **Create copy**.
2. Open **Model**, change **Seeds** to `73` and save. The copy keeps version 1, so this is version 2.
3. In **Train**, select version 2 under **Saved configuration** and start training.
4. Evaluate the new checkpoint on **generated-a**. Under **Compare saved reports**, select the first
   report.

The two runs have different checkpoints and share the same prepared features. Nothing was extracted or
built again.

## Stop

```powershell
python tools/studio.py down
```

Your experiment, runs and reports stay saved. Start the stack again to return to them.

## Next steps

- [Change and compare experiments](../how-to/change-an-experiment.md)
- [Monitor and recover jobs](../how-to/monitor-and-recover-jobs.md)
- Look up what each stage checks: [Dataset and Extract](../reference/studio-dataset.md),
  [Prepare](../reference/studio-prepare.md), [Model](../reference/studio-model.md),
  [Train](../reference/studio-train.md) and [Evaluate](../reference/studio-evaluate.md)
