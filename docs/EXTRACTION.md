# Extract hands and pose from a reviewed collection

[#75](https://github.com/peterbucci/signlab-platform/issues/75) runs in the local Python worker.
The camera app, Studio and training jobs can stay stopped. Only the operator registers sources.
The audit verifies existing registrations without decoding, creating assets or changing files.
Neither registration nor a successful extraction grants permission for training or distribution.

## Try five generated MP4s

Use Python 3.12 and uv 0.12.6. From the repository root, stage the public task files at
`artifacts/mediapipe/hand_landmarker.task` and `artifacts/mediapipe/pose_landmarker_lite.task`
from the [shared lock](../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json).
It records their source URLs, revisions, model cards, hashes and license. The worker does
no downloading. It verifies size and SHA-256 before using the requested files. Only the
hand task is needed if you choose `--streams hands` for both steps.

In PowerShell, choose a private directory outside all checkouts and approved input roots.
Use a fresh path for the example. Leave any native library diagnostics on the private machine.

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

Review `$sample.report.ready_for_full_pass`, permissions, exclusions, timing and projected
costs. The artificial clips contain moving colored blocks. Zero detected landmarks are expected.
For this example, all eligible clips are already in the sample. Confirm reuse with the next
command. Both detector counts and the number of decoded frames should be zero.

```powershell
$full = Invoke-SignLabExtraction extract @inputs --sample-version $sample.version | ConvertFrom-Json
$full.report | ConvertTo-Json -Depth 10
```

On Ubuntu install `libegl1 libgles2 libgl1 libportaudio2` for the MediaPipe runtime, including
on CPU-only machines. Set `PYTHONPATH=../../packages/storage/src:src` from `services/worker` and use the
same module arguments. Use `--models` for a different task directory. Both commands also
accept `--streams hands`, `--streams pose` or `--streams both` (default). A change to the
requested streams or their settings requires a new sample. Valid sibling assets remain reusable.

## Review original recordings

Use the [source registry](../packages/storage/README.md) to approve a read-only source root.
Dry-run registration before committing records. Supply `kind=recording`, the reviewed
`origin` (licensed or participant), `permission_id` and `permitted_uses` containing
`extraction` only where authorized. Keep the identity mapping and authority records separate.
Use pseudonymous globally scoped IDs. A recording ID must identify the actual source recording.

Create a separate private UTF-8 inventory containing only development material. Omit sealed
sources upstream. The following example illustrates a pending review and cannot authorize work.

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

- Use exact labels `hello`, `no`, `please`, `thank you`, `yes`. Set `authorized` only after
  reviewing the label and rights. Missing groups, mismatched permissions, duplicate content
  and conflicting identity records are excluded. A digest shared by conflicting records
  cannot be resolved by selecting the first row. Never infer signer IDs from filenames.
- Record framing as `complete` or `cropped`, occlusion as `clear` or `occluded`, and handedness
  as `left`, `right` or `both`. Distinguish a `visible`, `absent`, `out-of-frame` or
  `undetected` second hand only when review supports it. Otherwise leave each as `unknown`.
- Run the same three commands with the approved store and inventory. Audit counts refer to
  listed registrations. Unchecked decode and coverage fields are null. The sample takes the
  first eligible unique recordings in reviewed order for each sign. Review the warnings before
  proceeding. A full pass requires a verified sample covering every sign, the same inventory,
  eligible set, task identities and decoder. The worker holds one short video in memory at a time.
- `elapsed_ms` includes per-clip verification, processing and publication. `size_bytes` counts
  logical retained stream payloads. Estimates scale the observed sample mean to the eligible
  count. Cached and partially cached retries are excluded from cold time estimates. One sample
  per sign can reveal gross framing issues but gives a weak estimate of usable coverage.

## What the worker saves

Each task has a separate immutable [stream schema](../services/worker/src/signlab_worker/extraction/streams.py).
Every row uses the zero-based decoded frame index and signed source PTS rounded to microseconds.
The native tasks consume the same unmirrored, rotation-corrected RGB frame. Their VIDEO clocks
use relative integer milliseconds with increasing ticks. Preserve the original timestamps,
positive gaps and reset flags. Restart tracking on non-increasing time, a discontinuity over
100 ms or a skipped frame index. No face task runs.

- Each hand slot has 21 image points, the reported side and score when present, an identity
  local to the recording and an ambiguity flag. Assignment follows wrist and knuckle motion.
  A side change alone cannot swap identities. Ambiguity and long absences limit continuity.
  The raw side label depends on the source's mirror convention and needs operator review.
- A detected pose contains all 33 image landmarks, including eyes, nose, mouth corners,
  shoulders, elbows, wrists and hips. X and Y are fractions of image width and height.
  Z uses the model's relative depth scale, approximately in image-width units. The origin is
  the hand wrist or the pose hip midpoint respectively. These depths cannot be combined into
  a shared metric space. Smaller Z means closer to the camera.
- A measured point has a true mask independent of confidence. An empty detection produces a
  row with false masks. Never copy a previous frame. The in-memory synchronized view has
  shape N × 75 × 3 with NaNs for missing points and separate masks and scores. Pose coverage
  requires an anchor inside the image and visibility and presence at least 0.5 when supplied.
  Unknown scores are counted separately. Head uses the nose. Mouth requires both corners.

Stream keys include the source hash and group links, decoder and task versions, task bytes,
settings and schema. Detector boundaries, feature plans and timing observations stay out of
the key. A task failure discards that stream. A decode error discards the new prefix for all
tasks. Retry with the same command. Successful siblings survive. A mismatched timeline
cannot be joined. Only a complete set of requested streams earns a clip index, and only
a successful pass earns a collection version. Keep all IDs, versions and individual results
private. Share only reviewed aggregates, excluding identifying small groups.

## Read without retracking

`open_collection(store, review, version)` in [batch.py](../services/worker/src/signlab_worker/extraction/batch.py)
yields the reviewed clip and verified streams. Pass them to the [views](../services/worker/src/signlab_worker/extraction/views.py).
`primary_hand` uses the most complete unambiguous track and breaks ties by the earliest ID.
The output is raw float32 N × 21 × 3 in capture order. #66 requires at least ten observations,
a separate training permission review and a grouped split. Missing pose does not exclude
a usable hand. Existing raw hand inputs still use the [single-hand route](../services/worker/README.md#input-boundary).

For #76, `hands_only`, `pose_only` and `synchronized` require their respective streams.
Requesting two hands explicitly fails without simultaneous observations. Two raw hands have
126 coordinates, while a desktop plan has 63 positions and 63 velocities. Never substitute
one for the other. Interpolation, centering, motion features and subsets belong to #24.

## Process PopSign without keeping the videos

The [five-sign report](research/popsign-dataset.md) records the licensed replacement collection, quality
review, retained coverage, costs and limitations. The selection reads only cached assets.

The [PopSign runner](../tools/popsign_landmarks.py) uses the official
[PopSign ASL v1.0](https://signdata.cc.gatech.edu/view/datasets/popsign_v1_0/)
game archives for the five target signs. Georgia Institute of Technology and Deaf
Professional Arts Network provide the original recordings under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The retained data is a
transformation into synchronized hand and pose landmarks. Preserve that attribution
and the record of changes. Keep all source metadata, logs, landmarks and IDs private.

Stage the two pinned tasks and install the extraction extra as above. From the repo
root, supply an empty private directory outside Git for the first run. Use the same
directory to resume. The optional download step accesses only the publisher's HTTPS
archive endpoints. The extractor itself works offline.

```powershell
$env:PYTHONPATH = "$(Resolve-Path packages/storage/src);$(Resolve-Path services/worker/src)"
$root = Join-Path $env:LOCALAPPDATA "SignLab\PopSign"
uv run --project services/worker --locked --extra extraction python tools/popsign_landmarks.py --root $root --workers 4 --download
```

For one archive, add `--only val-hello`. For offline work, omit `--download` and put a
previously downloaded original in `incoming/val-hello.tar` beneath the private root.
The runner leaves manually supplied files in place. It cleans up its own downloads
only after checking the archive fingerprint, expected count and retained streams.
It reads each MP4 in memory and keeps at least 4 GiB in reserve. Interrupted jobs
can reuse complete streams. A damaged receipt or changed extraction settings block reuse.

The [published split counts](https://papers.nips.cc/paper_files/paper/2023/file/00dada608b8db212ea7d9d92b24c68de-Supplemental-Datasets_and_Benchmarks.pdf)
sum to 4,339 clips in 15 archives. The Georgia Tech game archives match every
per-sign total. They contain 91 fewer training clips and 91 more test clips than
the paper lists. Two TAR readers agreed on each differing count. The worker
accepts these counts only with the corresponding archive SHA-256 in `popsign.py`.
Check a changed release against its source before updating these values.

| Sign | Training | Validation | Test | Total |
| --- | ---: | ---: | ---: | ---: |
| Hello | 552 | 157 | 151 | 860 |
| No | 571 | 157 | 153 | 881 |
| Please | 569 | 159 | 155 | 883 |
| Thank you | 557 | 152 | 155 | 864 |
| Yes | 549 | 144 | 158 | 851 |
| **Total** | **2,798** | **769** | **772** | **4,339** |

The runner preserves the source labels
(`thankyou` maps to `thank you`), signer links and train, validation and test partitions.
Session IDs stay unknown. Labels are publisher annotations. Extraction does not verify
the intended gesture variant or establish evaluation eligibility. Keep test data out
of tuning and model selection.

Each completed archive has a `<split>-<label>.receipt` and the complete run has
`collection.receipt`. Use the receipt text as the index version with
`read_index(LocalStore(root / "store"), version, "signlab-popsign-archive/1")`.
Pass a version from its `clips` mapping to `popsign_clip.reopen(store, clip_version)`
for source metadata and both verified streams, even after temporary media is gone.
The archive URL, hash and opaque member key let a reviewer reacquire the same clip later.

## Verification and limitations

Run `uv run --locked --extra extraction pytest -q -k "extraction or popsign"` in `services/worker`.
Set `SIGNLAB_REQUIRE_NATIVE=1` to require both pinned tasks. Without assets the synthetic
tracker tests still exercise crossings, swaps, missing pose, reappearance, time resets,
permission failures, cache invalidation and atomic retries.

The [historical inventory](research/popsign-dataset.md#historical-inventory) stays separate from PopSign.
The following results use **only generated examples**.
The five labels are placeholders. Each file was unique and decodable. The local hand-only
run used PyAV 18.1.0 and MediaPipe 1.0.1 on Windows. The first clip includes runtime startup.

| Sign | Expected originals | Generated frames | Hand stream bytes | Time (ms) |
| --- | ---: | ---: | ---: | ---: |
| Hello | 60 | 12 | 4,378 | 5,645 |
| No | 71 | 12 | 4,378 | 275 |
| Please | 58 | 12 | 4,378 | 268 |
| Thank you | 53 | 12 | 4,378 | 295 |
| Yes | 68 | 12 | 4,378 | 285 |

Intervals alternated between 33 and 47 ms. As expected, there were no hand detections on
colored blocks. The next pass reused all five streams without decoding or tracking. A separate
generated MP4 with deterministic test trackers exercised the full 225-coordinate layout.
Changing only the pose identity produced 12 new pose calls and zero hand calls.
No historical recording was used to estimate PopSign visibility or cost.
