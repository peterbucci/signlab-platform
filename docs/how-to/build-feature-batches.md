# Build a feature batch

A feature batch is one processed dataset version that several classifiers can share. This guide uses the
command line. [Studio Prepare](../reference/studio-prepare.md) builds one through the private queue.

Start with preset **A**. To compare classifiers, keep the split, code and recipe the same. To study
features, change the recipe and keep the classifier. See the [presets](../reference/feature-plans.md).

## Try the full path with synthetic data

Use PowerShell from `services/worker` with Python 3.12 and uv 0.12.6. These commands create twenty
synthetic clips in a new private folder, check the split and preview the first eligible clip.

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

Select **A** and open `preview.json` in Studio. Expect seven stages, 3,780 valid values in the final
30 × 126 tensor and 302,400 payload bytes for 20 clips. For a custom recipe, replace `--preset A` with
`--plan` and the exported file.

```powershell
uv run --locked python -m signlab_worker.features build @job
uv run --locked python -m signlab_worker.features build @job
```

The second result should have the same version and `cache_hit` set to true. Keep the source files. They
are referenced, not copied.

## Edit a plan in Studio

Open [Feature plans](http://127.0.0.1:5180/#plans) under **Resources**. The editor also works without the
stack. From `apps/studio`, run `npm ci` and `npm run dev`. Unsaved edits are lost when you reload.

1. Clone a preset or saved version and name the draft. Use **A** for corrected v2, **v1** for live v1 or
   **A-body** for wrist motion relative to the shoulders.
2. Add, change or move groups. **Model input** shows the streams, channel order and SHA-256 fingerprint.
   A new name alone does not change the fingerprint.
3. **Save version** keeps a snapshot in this browser. Clearing site data removes it. **Archive** hides a
   version from the picker.
4. **Export plan JSON** writes the recipe for the worker. Preview an authorized sample, then choose the
   result under **Worker preview** to check shapes, counts and storage. Build the batch from the worker.

Studio checks that a preview matches the plan. It cannot check the sample's permissions, so use output
from your own worker.

## Use reviewed data

Supply the original reviewed projection, its split receipt and a pin you saved separately. **Never take
the trusted pin from an unverified receipt.** A changed split, permission, source or plan fails or makes a
new version, and a failed job never silently drops examples. Keep source IDs, receipts, private recipes,
tensors and weights out of Git.

## Use synchronized hand and pose streams

Presets other than v1 and A need [extraction streams](extract-landmarks.md) registered with training
permission. To preview one clip, pass its private registry IDs. Omit `--pose-id` for a hands-only plan.

```powershell
uv run --locked python -m signlab_worker.features preview-streams --store $store --preset C --hands-id $hands --pose-id $pose --count 20
```

For a split, add `--streams <private-json-file>` to both `preview` and `build`. The file is an array in
eligible order, with one array of registry IDs per clip, hands first, then pose if the plan needs it.
Register both streams with the clip manifest ID in `extraction_version`, matching the projection's
`artifact_id`.
