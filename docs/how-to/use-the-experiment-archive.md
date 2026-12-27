# Use the experiment archive

The repository ships 464 historical experiment records: 457 completed runs, six failures and one
entry still marked running when the archive was captured. Earlier experiments reused a clip-level
split, so keep these scores separate from claims about new signers. See the [evidence and source
mapping](https://github.com/peterbucci/signlab-research/blob/main/records/migration.md).

## Browse the records

Clone the repository or download and extract the source. Open
**[experiments.html](../../experiments.html)** from the local folder in a modern browser. Keep
`legacy/runs.js` next to it in the `legacy` directory. GitHub shows the HTML source instead of the
page.

Choose **Compare all four** for the original desktop selections. Or filter by model and status, open
a run ID to inspect its settings, and compare up to four records. All filtering stays on the device.
An archived file marked available was seen during the audit. It is not bundled here.

Python 3.10 or newer also works without third-party packages.

```sh
python tools/experiments.py
python tools/experiments.py list --model causal_tcn --status succeeded --search phase_c
python tools/experiments.py compare run-000354 run-000417 run-000439 run-000459
python tools/experiments.py list --csv > experiments.csv
```

## Verify the bundled records

From the root, run

```sh
python -B tools/verify_archive.py
python -B -m unittest discover -s tests -v
```

CI needs no private artifacts, credentials or sibling checkout. It regenerates canonical bytes from
the shipped archive and compares them with the [reference](../../tests/archive_reference.json).

On a mismatch stop import, retain original files and check the pinned revision. Do not refresh pins
to bypass a failure. See [migration](https://github.com/peterbucci/signlab-research/blob/main/records/migration.md) for private resolution and recovery.

## Check against the original source

For independent source reconciliation, export the pinned Git objects into an empty scratch
directory. From the platform root with the original SignLab repository available at `../signlab`,
run

```sh
git -C ../signlab archive -o "$PWD/../pinned.zip" c923c4ae82e87f558ca1196b4861b581de29fa13 docs/legacy/export/v1
python -m zipfile -e ../pinned.zip ../pinned
python -B tools/verify_archive.py --root ../pinned/docs/legacy/export/v1
```

Use fresh paths outside tracked content for the temporary export. Do not add the export to Git. The
verifier checks the [manifest and payload pins](../../tools/experiments.py), projects the five run
shards, joins promoted artifacts by full source ID and compares canonical JSON bytes with the
bundled reader. The [reference](../../tests/archive_reference.json) contains SHA-256 of each full
configuration and metrics object from the original shards, serialized with sorted keys, compact
separators and ASCII escapes. CI regenerates canonical bytes from the shipped archive and compares
those fingerprints without downloading upstream data. The optional source pass separately verifies
the reference. Do not refresh pins to bypass a failure.

The last full check is recorded in the [2026-12-22 archive
check](https://github.com/peterbucci/signlab-research/blob/main/records/2026-12-22-archive-check.md).
