# Frozen archive verification · #8

From a clean platform snapshot at `1667cddd58c915dc68d81090f394c03cb55ca0c3`, used the [pinned public v1 manifest](https://github.com/peterbucci/signlab/blob/c923c4ae82e87f558ca1196b4861b581de29fa13/docs/legacy/export/v1/manifest.json). No private artifacts, credentials or sibling checkout are required by CI.

```sh
python -B tools/verify_archive.py
python -B -m unittest discover -s tests -v
```

For independent source reconciliation, export the pinned Git objects into an empty scratch directory. From the platform root with the original SignLab repository available at `../signlab`, run

```sh
git -C ../signlab archive -o "$PWD/../pinned.zip" c923c4ae82e87f558ca1196b4861b581de29fa13 docs/legacy/export/v1
python -m zipfile -e ../pinned.zip ../pinned
python -B tools/verify_archive.py --root ../pinned/docs/legacy/export/v1
```

Use fresh paths outside tracked content for the temporary export. Do not add the export to Git. The verifier checks the [manifest and payload pins](../tools/experiments.py), projects the five run shards, joins promoted artifacts by full source ID and compares canonical JSON bytes with the bundled reader. The [reference](../tests/archive_reference.json) contains SHA-256 of each full configuration and metrics object from the original shards, serialized with sorted keys, compact separators and ASCII escapes. CI regenerates canonical bytes from the shipped archive and compares those fingerprints without downloading upstream data. The optional source pass separately verifies the reference. Do not refresh pins to bypass a failure.

## Results · 2026-12-22

Manifest `d6423532fa99ac0a0f5499d404cf9a1d6b220ff2eedf145c8abe5ad1e4b4b4c6`. Regenerated and bundled payloads matched at `cfb85144313f3578e36bc7aa216d22ab22d3f7a61dfb317ecb8a85538008dadb`. Both ID columns had 464 distinct values. Status totals were 457 succeeded, six failed and one historical running. Never schedule that row.

| Record | Family | Correct on reused clips | Full configuration and summary |
| --- | --- | ---: | --- |
| run-000354 | GRU | 53/62 | Match |
| run-000417 | LSTM | 51/62 | Match |
| run-000439 | TCN | 54/62 | Match |
| run-000459 | Dense with attention (legacy mamba label) | 52/62 | Match |

The TCN stored 0.8709677457809448, within 0.000001 of 54/62. These are development measurements on repeatedly inspected clips, separate from #100 and any independent test. No weight availability or recovery claim follows from metadata.

The root CI suite covers bad wrapper, corrupted bytes, wrong manifest, personal path substitution, extra field, duplicate ID, changed eligibility and eight promoted fingerprint mutations. On a mismatch stop import, retain original files and check the pinned revision. See [migration](records/migration.md) for private resolution and recovery.
