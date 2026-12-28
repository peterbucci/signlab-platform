# Private artifact storage

Register recordings, landmarks and model files where they are, publish processed data separately and find
a verified version again after a folder moves. It runs locally on Python 3.12 with the standard library.
The optional [catalog](../../docs/reference/catalog.md) needs `--extra catalog`.

## Try it with synthetic files

From `packages/storage` in PowerShell with uv 0.12.6. This creates temporary files outside Git.

```powershell
uv sync --locked
$work = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$source = Join-Path $work 'source'
$store = Join-Path $work 'store'
New-Item -ItemType Directory -Path $source | Out-Null
Set-Content "$source/clip.bin" 'synthetic clip'
Set-Content "$source/raw.bin" 'synthetic observations'
@(
    @{ relative_path = 'clip.bin'; kind = 'recording'; permission_id = 'p1' }
    @{ relative_path = 'raw.bin'; kind = 'landmarks'; extraction_version = 'hands-1' }
) | ConvertTo-Json | Set-Content "$work/sources.json" -Encoding utf8
function Invoke-SignLabStorage {
    uv run --locked --directory src python -m signlab_storage --output $store @args
}
Invoke-SignLabStorage approve archive $source
Invoke-SignLabStorage register archive "$work/sources.json" --dry-run
$rows = Invoke-SignLabStorage register archive "$work/sources.json" | ConvertFrom-Json
Invoke-SignLabStorage verify $rows[1].id
```

`new` is a new record, `duplicate` is a new record with bytes already seen and `existing` is a repeat. A
registration ID covers the source name, path, kind, permissions and content. Use relative paths with
forward slashes. Source folders must be outside Git and separate from the store.

Next, publish a dataset, move the source folder and find the dataset again.

```powershell
@{
    clips = @(@{
        landmarks_id = $rows[1].id
        recording_id = $rows[0].id
        clip_id = 'c1'
        signer_id = 's1'
        session_id = 't1'
        label = 'hello'
    })
    plan = 'v2'
    code_sha = git rev-parse HEAD
    split_sha256 = $null
    statistics_sha256 = $null
} | ConvertTo-Json -Depth 4 | Set-Content "$work/spec.json" -Encoding utf8
Invoke-SignLabStorage lookup "$work/spec.json"
Set-Content "$work/processed.bin" 'synthetic output'
$hash = (Get-FileHash "$work/processed.bin" -Algorithm SHA256).Hash.ToLowerInvariant()
$result = Invoke-SignLabStorage publish "$work/spec.json" "$work/processed.bin" --sha256 $hash | ConvertFrom-Json
Invoke-SignLabStorage verify $result.output_id
Invoke-SignLabStorage link $result.version run-01
Rename-Item -LiteralPath $source -NewName 'moved'
Invoke-SignLabStorage remap archive "$work/moved"
Invoke-SignLabStorage lookup "$work/spec.json"
```

The first lookup reports `miss`. The last returns the same version and output ID as `publish`. `remap`
checks every registered file before switching, so a wrong folder leaves the old mapping in place. The tool
never moves source files.

## Datasets

Call `lookup(store, spec)` or `publish(store, spec, chunks)` with a `DatasetSpec` and
`LocalStore(output)`. Pass `chunks` lazily so a match skips the work, and raise an error on failure or
cancellation. `store.manifest(version)` reads metadata, `store.verify(id)` checks a file and
`store.read(id)` returns verified bytes.

A version directory has `data` and a private `manifest.json`.

| Field | Meaning |
| --- | --- |
| `version` | SHA-256 of `inputs`. Order matters. |
| `inputs.format` | `signlab-dataset/1` |
| `inputs.clips` | Landmark and recording IDs, clip IDs, labels and pseudonymous signer and session IDs, in order. Missing values are `null`. |
| `inputs.sources` | Each file's ID, kind, SHA-256, size, origin, permission, permitted uses, extraction version and quality |
| `inputs.plan`, `inputs.plan_sha256` | The full [desktop plan](../contracts/desktop/README.md), `v1` or `v2`, and its digest |
| `inputs.code_sha` | Git revision of the producing code, or its SHA-256 |
| `inputs.split_sha256`, `inputs.statistics_sha256` | Digests of the split and fitted values. `null` only when the transform uses neither. |
| `output` | Processed file ID, kind, SHA-256, size and provenance |
| `sha256` | Checksum of every other field, from Python `json.dumps` with sorted keys and compact separators |

If a file is `missing` or `changed`, restore the exact original from a backup. `link` records which run,
and optionally which model (`--model-id`), used a version.

## Feature batches

For feature plans, import `FeatureSpec`, `lookup` and `publish` from `signlab_storage.feature_cache`. The
version covers the sources, `plan_sha256` and `code_sha256`. Add these when they apply.

| Field | When |
| --- | --- |
| `identity_sha256` | The output depends on sample order or which streams belong to a sample |
| `split_sha256` | The plan depends on the split |
| `statistics_sha256` | The plan uses values fitted on training data. Also needs the split. |

Leave the model and run ID out, so several classifiers can share a batch. Sources need a known origin
(`licensed`, `participant` or `synthetic`), a permission ID and `training` use. Flagged, quarantined and
rejected files are blocked. For reviewed imports, pass `expected_sha256` to `LocalStore.register`. A wrong or
missing digest stops the batch before anything is saved.

## Safety

- Registering a file records where it came from. **It grants no right to use it.**
- Use a trusted machine with one operator, read-only sources and private folder permissions. Approving and
  remapping folders are operator tasks.
- Use opaque IDs, never names or contact details. Keep identity mappings elsewhere, and do not log requests
  or tracebacks.
- Back up the store privately, including its configuration, manifests and links.
- Use a local disk. An abrupt exit can leave `.stage-*` folders. Remove them only when nothing is writing.

To run the tests, see [Run the checks](../../docs/how-to/run-checks.md#python-packages).
