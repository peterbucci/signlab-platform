# Extract hands and pose from a reviewed collection

Run the local Python worker on approved recordings. For what it saves, see
[landmark streams](../reference/landmark-streams.md). A successful extraction does not grant permission to
train on or share the result.

## Try five generated MP4s

You need Python 3.12, uv 0.12.6 and the [public landmark
tasks](set-up-development.md#get-the-public-landmark-tasks) in `artifacts/mediapipe`. From the repository
root in PowerShell, this uses a new private folder outside Git.

```powershell
Set-Location services/worker
uv sync --locked --extra extraction
$env:PYTHONPATH = "$(Resolve-Path ../../packages/storage/src);$(Resolve-Path src)"
$root = Join-Path $env:LOCALAPPDATA ("SignLab\video-" + [guid]::NewGuid())
function Invoke-SignLabExtraction {
    uv run --locked --extra extraction python -m signlab_worker.extraction @args
    if ($LASTEXITCODE -ne 0) { throw "Check the local extraction report" }
}
Invoke-SignLabExtraction example --output $root
$inputs = @("--store", "$root\store", "--inventory", "$root\inventory.json")
Invoke-SignLabExtraction audit @inputs
$sample = Invoke-SignLabExtraction sample @inputs --per-sign 1 | ConvertFrom-Json
$sample.report | ConvertTo-Json -Depth 10
```

Check `$sample.report.ready_for_full_pass`, the permissions, exclusions, timing and estimated costs. The
clips contain moving blocks, so expect zero landmarks. Then run the full pass.

```powershell
$full = Invoke-SignLabExtraction extract @inputs --sample-version $sample.version | ConvertFrom-Json
$full.report | ConvertTo-Json -Depth 10
```

Every clip was already in the sample, so the detector counts and decoded frames should be zero.

- Both `sample` and `extract` accept `--streams hands`, `pose` or `both` (default). Changing the streams or
  their settings needs a new sample.
- Use `--models` for a different task folder.
- On Ubuntu, install `libegl1 libgles2 libgl1 libportaudio2` and set
  `PYTHONPATH=../../packages/storage/src:src`.

## Review original recordings

1. Approve a read-only source folder with the [source registry](../../packages/storage/README.md). Dry-run
   the registration first. Supply `kind=recording`, the `origin` (licensed or participant), a
   `permission_id` and `permitted_uses` with `extraction` only where it is authorized.
2. Create a private inventory of development material only. Leave sealed sources out. This example is still
   pending review, so it authorizes nothing.

```json
{
  "format": "signlab-extraction-inventory/1",
  "purpose": "development",
  "review_id": "audit-1",
  "clips": [{
    "recording_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "signer_id": null,
    "session_id": null,
    "label": "hello",
    "permission_id": null,
    "authorized": false,
    "framing": "unknown",
    "occlusion": "unknown",
    "second_hand": "unknown",
    "handedness": "unknown"
  }]
}
```

3. Run the same three commands with your store and inventory. Review every warning before the full pass,
   which needs a verified sample covering all five signs.

When you fill in the inventory:

- Use the labels `hello`, `no`, `please`, `thank you` and `yes`. Set `authorized` only after reviewing the
  label and the rights.
- Use pseudonymous IDs. A recording ID must identify the real source. **Never infer signer IDs from
  filenames.**
- Set framing to `complete` or `cropped`, occlusion to `clear` or `occluded`, handedness to `left`, `right`
  or `both`, and the second hand to `visible`, `absent`, `out-of-frame` or `undetected`. Otherwise use
  `unknown`.
- Clips with missing groups, mismatched permissions, duplicate content or conflicting identities are
  excluded.

Time and storage estimates scale from the sample. One clip per sign can show framing problems but says
little about overall coverage.

## Process PopSign without keeping the videos

The [PopSign runner](../../tools/popsign_landmarks.py) turns the five target signs of
[PopSign ASL v1.0](https://signdata.cc.gatech.edu/view/datasets/popsign_v1_0/) into hand and pose landmarks.
The recordings come from Georgia Institute of Technology and Deaf Professional Arts Network under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Keep that credit and a note that the data was
changed. Keep metadata, logs, landmarks and IDs private.

From the repository root, use an empty private folder outside Git. Use the same folder to resume.

```powershell
$env:PYTHONPATH = "$(Resolve-Path packages/storage/src);$(Resolve-Path services/worker/src)"
$root = Join-Path $env:LOCALAPPDATA "SignLab\PopSign"
uv run --project services/worker --locked --extra extraction python tools/popsign_landmarks.py --root $root --workers 4 --download
```

- Add `--only val-hello` for one archive.
- To work offline, omit `--download` and put the original in `incoming/val-hello.tar` under the private
  root. Files you supply are never deleted. Downloads are removed once their results are verified.
- The runner keeps at least 4 GiB free. A damaged receipt or changed settings block reuse.

There are 4,339 clips in 15 archives: 2,798 for training, 769 for validation and 772 for testing. The
archives hold 91 fewer training clips and 91 more test clips than the paper lists, so the worker accepts
its counts only with the matching archive SHA-256 in `popsign.py`. **Keep test data out of tuning and model
selection.** The [dataset record](https://github.com/peterbucci/signlab-research/blob/main/data/popsign-dataset.md)
has the selection, quality review and limits.

Each archive has a `<split>-<label>.receipt`, and the full run has `collection.receipt`. To read them, pass
the receipt text as the version to
`read_index(LocalStore(root / "store"), version, "signlab-popsign-archive/1")`, then a version from its
`clips` to `popsign_clip.reopen(store, clip_version)`.

## Rehearse extraction in Studio

The [private stack](run-the-private-stack.md) runs the same extraction as a tracked job. With it running,
create the generated inputs. Skip `tasks` if you only want raw hands.

```powershell
python tools/studio.py fixtures
python tools/studio.py tasks
python tools/studio.py pair
```

1. In [Datasets](http://127.0.0.1:5180/#datasets), open Motion study raw and Motion study video. Each has
   eight distinct inputs and one repeat. Review and register both.
2. Create an experiment, choose Motion study raw and **Save and continue**. Select **Hands** and choose
   **Register landmarks**. Raw input has no **Pose**.
3. Use **Experiment actions → Duplicate**. In the copy, choose Motion study video, select **Hands** and
   **Pose**, save and choose **Start extraction**. To try recovery, cancel, confirm and retry.
4. Open **Registered outputs** and expand a clip. Expect 12 frames and zero detections, because the videos
   show moving shapes.
