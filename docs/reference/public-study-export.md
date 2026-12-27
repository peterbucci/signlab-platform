# Public research data · version 1

[Research #89](https://github.com/peterbucci/signlab-platform/issues/89) uses one reviewed
development comparison. [Study #100](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-results.md) and its [protocol](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-protocol.md)
explain selection, omissions, measurement conditions and uncertainty. See the
[dataset selection and credit](https://github.com/peterbucci/signlab-research/blob/main/data/popsign-dataset.md) and [V2 design](../explanation/product-design.md).

## Review boundary

The [exporter](../../tools/export_public_study.py) reads only the checked-in aggregate
[grid at 21970d8](https://github.com/peterbucci/signlab-platform/blob/21970d83a5703c3a101b77fc9a3d22b373829bdf/apps/studio/resources/grid.json).
The input SHA-256 pins every byte, including discarded fields. Any new record, field or
changed value requires review. The exporter constructs new objects from the following list.
It never follows paths or opens a model, database, participant record or run directory.

| Public fields | Meaning |
| --- | --- |
| version, study, scope | `signlab-public-study/1`, 100, development-only |
| labels, clipsByLabel, trainingClips, seeds | Five-label order, cohort denominators, 2,475 common training clips and seeds 42, 43, 44 |
| rows[].model, input | Three allowlisted classifiers crossed with Hand only, Image path and Shoulder path |
| matched and full correct, missing | Correct counts in seed order and pooled missing-input count for each cohort |
| parameters, checkpointBytes | Trainable parameters and largest Keras checkpoint including optimizer state |
| medianMs, p95Ms | Warmed single-clip CPU model calls, rounded to 0.01 ms on the shared study host |

All 27 fits completed. The [export](../../apps/demo/resources/public-study-v1.json) contains
no signer or session identifiers, sample keys, raw predictions, per-person summaries,
coordinates, media, private paths, links to private storage, hashes of private artifacts,
weights, model files, confusion matrices, training logs or job state. No additional fields
from the historical archive or Studio are used. The original archive and Studio stay intact.

## Comparing like with like

The chart varies exactly one dimension and uses one cohort at a time. Each run scores 693
matched or 694 full validation clips. The additional Yes clip has no shoulder reference.
Each shoulder model therefore has three missing inputs across the three full runs. Those
attempts stay in the denominator. They are neither failed fits nor measured camera misses.

The displayed mean is total correct divided by three times the clip count. The sample
standard deviation uses the three unrounded seed accuracies and divisor two. A small
spread is no guarantee of performance on new signers. The validation split informed
checkpoint choice. Model time pools all supported clips across seeds (2,082 hand or
image calls and 2,079 shoulder calls). Changing the accuracy denominator leaves it fixed.

For example, comparing #99's hand-only accuracy with #100's matched shoulder accuracy
would change both the training set and the validation cohort. This is why #99 and #76
are references only. The 464 historical records have a different split and model history.
The 722 provider test clips stayed sealed. Live performance and independent accuracy
cannot be inferred from these data. Missing evidence is never converted into a zero score.

## Reproduce and inspect

Use Python 3.10+ from the repository root. The first command verifies the checked-in bytes.
The second regenerates them from the pinned source. Regeneration is separate from building.

```sh
python -B tools/export_public_study.py
python -B tools/export_public_study.py --write
git diff --exit-code -- apps/demo/resources/public-study-v1.json
python -B -m unittest discover -s tests -p test_public_study.py
```

The Vite build accepts only the public JSON at its exact path and SHA-256
`b52f73ab2a5a71abadbab64e1cd050d93a266fb8eabbfc821610002c10b96d47`.
It bundles the data in the entry script. The site makes no research requests. A new
version requires reviewing the source, fields, denominators, wording and output digest
together. Never update a pin just to make a check pass.

Run the [demo checks](../../apps/demo/README.md) including `npm run test:staging`, `npm run build`,
`npm run test:browser` and `npm run test:presentation`. Negative tests inject synthetic
sensitive fields, a raw import, a Studio import and forbidden release markers. The browser
checks cover a cold research visit without camera or storage, offline controls, keyboard
focus and responsive layouts. Only the three reviewed static entry files belong in a preview.
