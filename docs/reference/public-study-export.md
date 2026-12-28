# Public study export

The public Research page shows one reviewed development comparison from
[signlab-research](https://github.com/peterbucci/signlab-research/blob/main/studies/classifiers-by-inputs-results.md).
Its [data file](../../apps/demo/resources/public-study-v1.json) holds totals only.

## Contents

The [exporter](../../tools/export_public_study.py) copies only these fields from a
[pinned grid](https://github.com/peterbucci/signlab-platform/blob/21970d83a5703c3a101b77fc9a3d22b373829bdf/apps/studio/resources/grid.json).

| Public fields | Meaning |
| --- | --- |
| `version`, `study`, `scope` | `signlab-public-study/1`, 100, development-only |
| `labels`, `clipsByLabel`, `trainingClips`, `seeds` | Label order, clips per label, 2,475 training clips and seeds 42, 43 and 44 |
| `rows[].model`, `input` | Three classifiers with Hand only, Image path and Shoulder path |
| `matched` and `full` with `correct`, `missing` | Correct counts in seed order and missing inputs |
| `parameters`, `checkpointBytes` | Trainable parameters and largest checkpoint, including optimizer state |
| `medianMs`, `p95Ms` | CPU model time for one clip, rounded to 0.01 ms |

It has no signer or session IDs, sample keys, single predictions, coordinates, media, private paths,
weights or logs.

## Reading the numbers

- A run scores 693 matched clips or 694 full ones. The extra Yes clip has no shoulder reference, so it
  counts as missing for the shoulder models and stays in the total.
- Accuracy is total correct divided by three times the clip count. The spread is the sample standard
  deviation over three seeds.
- These clips also guided checkpoint choice, so the results say nothing about new signers or live use. Never
  compare them with the archive or another study, which used different clips.

## Check or regenerate

Use Python 3.10+ from the repository root. The first command verifies the file, and the second rebuilds it.

```sh
python -B tools/export_public_study.py
python -B tools/export_public_study.py --write
git diff --exit-code -- apps/demo/resources/public-study-v1.json
python -B -m unittest discover -s tests -p test_public_study.py
```

The build accepts this file only at its exact path and SHA-256
`b52f73ab2a5a71abadbab64e1cd050d93a266fb8eabbfc821610002c10b96d47`. A new version needs a review of the
source, fields, totals, wording and digest together. **Never update a pin just to make a check pass.** Then
run the [demo checks](../how-to/run-checks.md#demo-only).
