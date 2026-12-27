# Build a feature batch

A feature batch is one processed dataset version that several classifiers can share. [Studio
Prepare](../PREPARE.md) builds one through the private queue. This guide uses the command line.
See the [feature plan reference](../reference/feature-plans.md) to pick a preset.

Start with **A** to compare classifiers on the corrected single-hand desktop v2 input. Keep
the reviewed split, processing code and recipe fixed. A different classifier can then consume
the same private dataset version. To study a change in features, make a new version of the
recipe and keep the classifier fixed.

## Try the full path with synthetic data

Use PowerShell from `services/worker` with Python 3.12 and uv 0.12.6. Choose a fresh private
directory outside Git. Keep the store separate from the source. These commands create
twenty synthetic clips, audit the split without fitting, and preview the first eligible clip.

```powershell
uv sync --locked
$env:PYTHONPATH = "$(Resolve-Path src);$(Resolve-Path ../../packages/storage/src);$(Resolve-Path ../../packages/contracts/src)"
$root = Join-Path $env:LOCALAPPDATA ("SignLab\features-" + [guid]::NewGuid())
uv run --locked python -m signlab_worker.training example --plan v2 --output "$root\source"
$source = "$root\source\manifest.json"
uv run --locked python -m signlab_worker.training compare --manifest $source --split groups-1 --output "$root\audit" --audit-only
$pin = (Get-Content "$root\audit\protocol.json" -Raw | ConvertFrom-Json).audit.receipt_sha256
$job = @("--manifest", $source, "--split", "groups-1", "--receipt", "$root\audit\inputs\split.json",
         "--split-sha256", $pin, "--store", "$root\store", "--preset", "A")
uv run --locked python -m signlab_worker.features preview @job --index 0 | Set-Content -Encoding utf8 "$root\preview.json"
```

Select **A** and open `preview.json` in Studio. Expect seven stages including observations,
3,780 valid scalar values in the final 30 × 126 tensor and 302,400 payload bytes for 20 clips.
Use `--plan` with the exported filename in place of `--preset A` to use a custom recipe.
A preview reports one clip's exclusion status. The audit records all split exclusions.

```powershell
uv run --locked python -m signlab_worker.features build @job
uv run --locked python -m signlab_worker.features build @job
```

The second result should have the same version and `cache_hit` set to true. This rechecks
the registered sources and published bytes. The first run registers reviewed references
without copying or modifying the landmark files. Keep the source available for later checks.

In the [standalone Studio editor](../../apps/studio/README.md#try-a-plan), plans keep local version
history and can be exchanged as files.

## Use reviewed data

For development, supply the original reviewed projection and an independently reviewed
[split receipt](https://github.com/peterbucci/signlab-platform/issues/25) and pin. Never
derive the trusted pin from an unverified receipt. Only eligible rows enter the cache.
A changed split, permission, source, stream association or plan fails verification or creates
a separate version. A failed job cannot silently drop examples. Work on private local storage
and keep source IDs, receipts, recipes linked to private studies, tensors and weights out of Git.

## Use synchronized hand and pose streams

Presets other than v1 and A need [extraction streams](extract-landmarks.md) registered
with training authorization. To preview one clip, pass its private registry IDs. Omit `--pose-id`
for a hands-only plan.

```powershell
uv run --locked python -m signlab_worker.features preview-streams --store $store --preset C --hands-id $hands --pose-id $pose --count 20
```

For a split, add `--streams <private-json-file>` to both preview and build and select the
matching preset. Supply an array in eligible order with one array of registry IDs per clip,
hands first and pose only when required. Register both streams with the shared clip manifest
ID in `extraction_version`, matching the projection's `artifact_id`. The worker verifies origin,
timeline and the original longest hand against the audited NPY before producing a batch.
Reusing these registrations requires no video decoding or landmark extraction.
