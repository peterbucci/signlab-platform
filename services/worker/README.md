# Desktop training worker

Extract landmarks, build features and train a **five-sign** classifier on one local CPU. It needs no
camera, web server or database. Weights stay private and never change the browser's models.

| Task | Guide |
| --- | --- |
| Train on generated data for the first time | [Synthetic tutorial](../../docs/tutorials/train-a-synthetic-model.md) |
| Freeze a split, train or verify the architectures | [Train with the worker](../../docs/how-to/train-with-the-worker.md) |
| Edit a recipe and cache a split | [Build a feature batch](../../docs/how-to/build-feature-batches.md) |
| Extract hands and pose from video | [Extract landmarks](../../docs/how-to/extract-landmarks.md) |
| Run the tests | [Run the checks](../../docs/how-to/run-checks.md#python-packages) |

See also the [classifiers](../../docs/reference/classifiers.md),
[input files](../../docs/reference/training-inputs.md) and
[feature plans](../../docs/reference/feature-plans.md). To repeat a published study, follow its protocol in
[signlab-research](https://github.com/peterbucci/signlab-research).

## Outputs and verification

Use `--threads 1` (default) to `4`. This does not cap the total OS threads. Ctrl+C stops between clips,
batches or epochs.

Each run gets a new private folder with `run.json`, updated after every epoch, and `best.keras`, published
only after it reloads with matching predictions. **Use a checkpoint only if `status` is `succeeded` and its
recorded hash matches.** Never reuse the folder of a failed, canceled or killed run.

The record includes the data, plan, code and environment versions, settings, metrics and per-clip
predictions. On the same runtime and hardware, repeat runs should match within 1e-6. Checkpoint bytes can
differ because they contain timestamps.
