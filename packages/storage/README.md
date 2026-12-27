# Private artifact storage

Register recordings, pre-extracted landmarks and model files in place. Publish processed
data separately and find a verified version again after moving a source directory. This
Python 3.12 file store runs locally with the standard library. The optional
[catalog integration](../../docs/reference/catalog.md) uses psycopg with PostgreSQL 17. Use
`uv sync --locked --no-dev` for the standalone CLI or add `--extra catalog` for administration.

## Try it with synthetic files

From `packages/storage` in PowerShell, run the following with uv 0.12.6. The example
creates disposable, synthetic bytes outside Git. Only the test setup writes to the source.
Use a dedicated directory with user-only access for real work.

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

Preview hashes each source without persisting records. Results follow request order.
`new` identifies a new record, `duplicate` a distinct record with known bytes and
`existing` a repeated registration. A registration ID hashes the logical root alias,
relative name, kind, provenance, content SHA-256 and byte count. Different permissions or
source names keep distinct IDs even when content matches. Use slash-separated relative
names. Roots must be outside Git and disjoint from the output directory.

Create a dataset request and test reuse after relocation. Only move the temporary synthetic
directory created above. The CLI never moves source files.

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

The first lookup reports `miss`. The last returns the same version and output ID as
`publish`. Remapping checks every relative name against its registered hashes before
switching the root pointer. A file can have several registered revisions. Old IDs still
require their exact bytes. Keep read-only source snapshots to reproduce old versions.
A wrong replacement leaves the previous mapping intact.

## Manifest and provider contract

Call `lookup(store, spec)` or `publish(store, spec, chunks)` with a `DatasetSpec` and
an `ArtifactStore` provider. The local provider is `LocalStore(output)`. Supply a lazy
iterable of byte chunks so a verified hit skips computation. A producer must raise on
failure or cancellation. The CLI imports an already completed file with an expected
SHA-256. It refuses a conflicting digest even on a cache hit.

Each published directory contains `data` and a private `manifest.json`. Read the latter
through `store.manifest(version)` for metadata, even when original media is offline.
Use `lookup` to verify current inputs and output before reuse. `store.verify(id)` checks
the bytes without loading a whole file into memory. `store.read(id)` verifies the exact
bytes it returns.

| Field | Meaning |
| --- | --- |
| `version` | SHA-256 of the canonical `inputs` object. Sequence order matters. |
| `inputs.format` | `signlab-dataset/1` |
| `inputs.clips` | Ordered raw landmark IDs, optional parent recording IDs, clip IDs, labels and pseudonymous signer/session IDs. Missing values are JSON `null`. |
| `inputs.sources` | Referenced artifacts in first-use order with ID, kind, SHA-256, byte count, origin, permission ID, permitted uses, extraction version and quality. |
| `inputs.plan` and `inputs.plan_sha256` | Complete [shared desktop plan](../contracts/desktop/README.md) and its digest. Select `v1` or `v2` explicitly. |
| `inputs.code_sha` | Full Git revision of the producing code or SHA-256 of the implementation. |
| `inputs.split_sha256` and `inputs.statistics_sha256` | Digests of the exact split and fitted parameters when applicable. Use `null` only when the transform does not depend on them. |
| `output` | Processed artifact ID, kind, SHA-256, byte count and provenance. The ID is `processed-` followed by the version. |
| `sha256` | Checksum of all other manifest fields. Canonical JSON uses Python `json.dumps` with sorted keys, compact separators, ASCII escapes and no nonfinite values. |

The producer supplies accurate code, split and statistics identities. Changing a dependency
creates a different version. Re-register changed sources to obtain new IDs. `missing` or
`changed` on an existing reference is an integrity error. Restore the exact file from a
trusted backup. The store never repairs it by replacing the version.

`link` adds a separate `signlab-dataset-link/1` record containing the version,
experiment ID and optionally a verified model artifact (`--model-id`). Use
`store.read_link(key)` to verify that record. Later runs leave previous manifests intact.

## Reusing feature batches

For worker feature plans, import `FeatureSpec`, `lookup` and `publish` from
`signlab_storage.feature_cache`. These use the same provider and publication rules as
desktop datasets. A `signlab-feature-batch/1` manifest records the following inputs.

- `sources` contains each registered landmark ID once, in first-use order. The cache
  verifies the bytes and includes the full artifact provenance in the version.
- `plan_sha256` and `code_sha256` identify the complete plan and its implementation.
- Supply `identity_sha256` for jobs whose output depends on ordered sample membership
  or the assignment of streams to samples.
- Supply `split_sha256` for split-dependent plans. Fitted transforms require both
  the split digest and `statistics_sha256` for the exact training parameters.

Model choice and run IDs stay outside the key. Pass a lazy producer to `publish` so a
classifier change can reuse verified bytes. Raise on cancellation or failure. The cache
checks the sources again before commit and reports damage on reuse.

Sources must have a known origin (`licensed`, `participant` or `synthetic`), a permission
ID and explicit `training` use. Flagged, quarantined and rejected inputs are blocked. An
extraction-only permission for a processed stream does not authorize training. Verify
training permission independently and register the approved landmark export first.
For reviewed imports, pass `expected_sha256` to `LocalStore.register` as a mapping
from each relative path to its approved digest. A missing or mismatched pin stops the
batch before any new source records are written.

## Operating boundaries

- Use a trusted, single-operator filesystem, read-only sources and private OS permissions.
  Keep the root configuration, source locators, request files, manifests, payloads and
  links in private backups. Keep identity mappings separately. Supply opaque tokens for
  metadata and never enter names or contact details. The CLI emits only IDs,
  statuses and error codes. Do not log private requests or native tracebacks.
- Approval and remapping are operator actions. Resolve only registered IDs in service code.
  The adapter rejects path traversal, links and junctions beneath a source root. Keep
  configuration and mounted directories protected from other writers.
- Registration records provenance. It grants no processing rights. Authorization, array
  validation and extraction belong to [ingestion](https://github.com/peterbucci/signlab-platform/issues/23).
  Historical matching belongs to [the archive resolver](https://github.com/peterbucci/signlab-platform/issues/10).
- Use a local volume supporting atomic same-directory rename and, on POSIX, hard links.
  A writer flushes and verifies the payload in a unique staging directory, then publishes
  the complete directory in one rename. The first successful writer wins. A retry checks
  that winner. An abrupt exit may leave unpublished `.stage-*` directories. Remove these
  only with writers stopped. No automatic cleanup touches original data.

## Checks

Run from `packages/storage`. Tests create only synthetic temporary files.

```sh
uv sync --locked
uv run --locked ruff check src tests
uv run --locked ruff format --check src tests
uv run --locked mypy src tests
uv run --locked pytest -q
```
