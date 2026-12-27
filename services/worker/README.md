# Desktop training worker

Train a fresh **five-sign** classifier from raw, single-hand XYZ observations. Run one job in
one local CPU process. The worker uses the [shared desktop features](../../packages/contracts/desktop/README.md)
and versioned Keras graphs. No camera, original checkout, model download, database, web server or
UI is required. The resulting weights stay private and never change the browser catalog.

For the lightweight synthetic CLI and queue consumer, see the [independent stack guide](../../docs/how-to/run-the-private-stack.md).
The `synthetic` dependency group needs only the shared validation runtime. Use a separate
environment for it to preserve the full research environment used by the guides below.

## Guides

| Task | Guide |
| --- | --- |
| Train on generated data for the first time | [Synthetic tutorial](../../docs/tutorials/train-a-synthetic-model.md) |
| Freeze a split, train a recipe or verify all seven architectures | [Train with the worker](../../docs/how-to/train-with-the-worker.md) |
| Edit a recipe, preview a clip and cache a split | [Build a feature batch](../../docs/how-to/build-feature-batches.md) |
| Extract hands and pose from video | [Extract landmarks](../../docs/how-to/extract-landmarks.md) |
| Run the tests | [Run the checks](../../docs/how-to/run-checks.md#python-packages) |

Look up the [classifiers and desktop recipes](../../docs/reference/classifiers.md),
[input files](../../docs/reference/training-inputs.md) and [feature plans](../../docs/reference/feature-plans.md).

## Repeat a published study

| Study | Protocol | Results |
| --- | --- | --- |
| Wrist centering, nine matched pairs | [Protocol](../../docs/research/centering-protocol.md) | [Results](../../docs/research/centering-results.md) |
| Seven classifiers, 21 fits | [Protocol](../../docs/research/classifiers-protocol.md) | [Results](../../docs/research/classifiers-results.md) |
| Landmark inputs with Dense + Attention fixed | [Protocol](../../docs/research/landmarks-protocol.md) | [Results](../../docs/research/landmarks-results.md) |
| Three classifiers on three inputs | [Protocol](../../docs/research/classifiers-by-inputs-protocol.md) | [Results](../../docs/research/classifiers-by-inputs-results.md) |

## Outputs and verification

Use `--threads 1` (default) through `4` for native math and TensorFlow intra-op parallelism.
Inter-op parallelism is one. These limits do not cap the total OS thread count or reserve CPU
for the camera. The worker isolates Keras defaults and enables deterministic CPU operations.
Ctrl+C or the job cancellation callback requests a stop between clips, batches or epochs.
A running native operation must finish before cancellation can take effect.

The worker reserves a new directory, atomically updates `run.json` after each epoch and
stages the best checkpoint privately. It reloads the checkpoint in safe mode and compares
predictions on up to 32 validation examples, then checks first-maximum accuracy over the
entire validation split before publishing `best.keras`. Per-clip predictions and timings in
the run record are private. Accept only
`status = succeeded` and verify the recorded checkpoint hash before reuse. Failed or cancelled
attempts have a separate terminal record. A hard kill can leave an incomplete attempt.
Never reuse that directory. Keep the entire directory private.

The record contains the manifest digest, plan identity, worker source and lockfile hashes,
environment, label order, settings, split, dataset ID, counts, epoch metrics, elapsed time
and selected checkpoint metadata. Compare metrics and predictions within absolute tolerance
1e-6 on the same runtime and hardware. Serialization timestamps can change checkpoint bytes.
