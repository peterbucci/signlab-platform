# Studio experiments and dataset intake

The first two stages use [durable execution](reference/jobs.md) and [event recovery](how-to/monitor-and-recover-jobs.md).
The standalone feature editor and historical comparisons remain available. [Prepare](PREPARE.md) follows extraction. Model,
Train, Evaluate and Register are disconnected. No draft, cache entry or successful extraction
implies a trained model or a valid evaluation.

## Rehearse with generated inputs

Use the [private stack](STACK.md) from the repository root. Python 3.10+ and a working
Docker Compose v2 Linux engine are required. The default launch never mounts a source folder.
These commands create generated inputs in the private results volume, fetch only the two
[public task files](../packages/contracts/landmarks/mediapipe-tasks-1.0.1.lock.json)
and check their hashes. Skip the tasks command for raw hands alone.

```powershell
python tools/studio.py
python tools/studio.py fixtures
python tools/studio.py tasks
python tools/studio.py pair
```

1. Open [Experiments](http://127.0.0.1:5180/#experiments). Enter the private five-minute
   code. Create **Hand motion baseline**. Studio saves a named, editable draft.
2. Open **Datasets**. Check the dry runs for Motion study raw and Motion study video.
   Each contains eight distinct inputs and one repeated file. Inspect approval, grouping
   coverage and class counts. Register both. Repeating inspection or registration uses
   the same version identity. No job starts here.
3. Return to **Experiments**, reopen the baseline and choose Motion study raw. Choose
   **Save and continue**, then select Hands and choose **Register landmarks**. Pose is unavailable.
   Each of the eight sequences contains 48 generated frames of float32 coordinates.
   The worker validates and normalizes their layout. These are test inputs with no
   measured timing, camera, signer performance or handedness.
4. Review the receipt, clip and stream IDs. Reload and use **Experiment actions → Duplicate**. The
   copy keeps the verified IDs with no new extraction. The original is unchanged.
5. In the copy select Motion study video and save. On Extract select Hands and Pose, save and start extraction.
   Open Jobs & lineage or follow the embedded monitor. Cancel and confirm, then retry.
   Refresh during execution. The experiment URL identifies the same saved revision's
   workspace and returns to the latest saved state without an automatic submission.
6. Inspect **Registered outputs** and expand a clip. Each MP4 contains twelve frames of
   moving geometric shapes. Both real MediaPipe tasks run in VIDEO mode. Expect zero
   human detections, missing shoulder anchors, native timestamps and valid missingness
   masks. The fixture labels are protocol inputs only. Never infer recognition accuracy
   or training suitability from a successful batch.

Stop with `python tools/studio.py down`. Keep the credential profile and both named
volumes. For a full isolated run use the following with Node 24 and npm available.

```powershell
$env:SIGNLAB_BROWSER_CHECK = "1"
python tools/studio.py check
```

This creates a unique test project and performs the archive, restore, queue, monitoring,
worker, Studio and [raw version cardinality](../tests/catalog_intake.sql) checks. A test-only consumer injects one missing read on raw clip three. The real retry verifies
seven cached results and registers the remaining clip without modifying any source. The SQL
check rolls back two temporary feature references. CI captures the generated-input
[Chromium rehearsal](../apps/studio/browser/intake.mjs) on pull requests. The private
development project is never a test target. Docker Desktop on the Windows development
host denied access to both engine pipes and WSL from the managed shell. Check
`docker info` and `docker compose version` in the interactive user's PowerShell first.
No volume reset, WSL unregister, engine switch or permission changes are needed for these checks.

## Reviewed private sources

The operator selects a dedicated development-only source directory outside Git. Never
point the stack at an unreviewed research root or a sealed evaluation split. The review
is an operator attestation. Confirm permission for extraction before exposing the
directory. Use a nonidentifying dataset alias and opaque group keys. Signer and session
links are digested for grouping. Do not use participant names as aliases or keys.

Place one `review.json` inside that directory. Use either `raw` or `video` per manifest.
Replace the example checksum with the actual lower-case SHA-256. The directory and
manifest are mounted read-only in the worker only. No file picker accepts arbitrary
paths from a browser.

```json
{
  "format": "studio-review/1",
  "dataset": "Reviewed development batch",
  "origin": "licensed",
  "authorized": true,
  "permission": "review-2026-a",
  "use": "extraction",
  "route": "raw",
  "clips": [
    {"file":"one.npy","sha256":"<sha256>","label":"yes","signer":"group-a","session":"session-a"}
  ]
}
```

```powershell
$env:SIGNLAB_INBOX = "D:\Approved\DevelopmentBatch"
python tools/studio.py
python tools/studio.py intake
python tools/studio.py pair
```

Keep the same explicitly selected root through restart. Re-run the launcher when changing
mounts. Registration leaves sources in place. An original must be available at the
approved relative location with the same checksum to re-extract. The API has read-only
access to the managed results volume. Private intake locators are held by the #63 store.
Never publish its contents, raw worker logs, credentials, downloaded tasks or research files.

- Supply 1–63 eligible clips per version, up to 126 reviewed entries and 64 MiB per file.
  Split larger collections into reviewed batches. Supported labels are hello, no, please,
  thank you and yes. Use licensed or participant origin. Only the fixture command supplies
  synthetic origin. Unknown permission, bad hashes, conflicting groups or labels fail closed.
- Raw input is C-order little-endian float32 NumPy v1/v2, 1–18,000 frames × 21 × 3
  or interleaved × 63. Coordinates must be finite, with normalized x/y and absolute z
  at most four. Empty hands, pickle payloads, padded or velocity features such as
  30 × 126 are rejected. Missing groups remain unknown and exclude independent evaluation.
- Videos require confirmed signer and session keys. Missing files and ungrouped videos
  are excluded and counted. Use self-contained MP4 and the pinned tasks. Hands and pose
  use the existing #75 decoder timeline, confidence masks, handedness and body anchors.
  No face processing is enabled. A cache hit still checks content integrity.
- Intake stores a reviewed offer. Only **Register** creates a catalog version. If a job
  fails, restore the approved original or task files and retry. A changed source needs
  a fresh review and version. Cached valid units survive interruption. Cancellation
  revokes publication immediately. Native work may finish the current clip before stopping.

## Contracts and Prepare

[Migration 007](../packages/storage/migrations/007_workspace.sql) adds restricted functions.
Only the dispatcher executes them. No new database login, table grants, model runtime
in FastAPI or incoming media endpoint is required.

| Interface | Responsibility |
| --- | --- |
| Worker offer and paired `GET /monitor/datasets` | One raw version per manifest, separate features and batches, aggregate provenance and eligibility. Pending dry runs have no version ID. |
| `POST /monitor/datasets` | Promote an operator-reviewed digest once, independent of preprocessing. |
| Paired `GET` and `POST /monitor/experiments` | List the current draft or frozen revision of each experiment. Save draft inputs with a prior-token check or copy to a new identity. |
| `POST /monitor/experiments/{experiment_id}/rename` | Edit the display name independently, with a previous-name check. |
| `GET /monitor/experiment-revisions` | Read every frozen Studio revision, including historical results. |
| `POST /monitor/experiments/{revision}/extract` | Freeze the current draft and submit an explicit idempotent leased job. Reuse an existing compatible batch without queueing. Each deliberate retry after failure or cancellation has its own job ID. |
| Worker `/queue/{job}/publish` and `/failed-clips` | Hash and verify the bounded receipt and each pinned stream before the final lease check. Register all units together, or record failed ordinals with no batch. |

The worker processes one job at a time on one CPU with 768 MiB and 128 process/thread
slots for native libraries. Intake requests stay bounded to 4 KiB. A multi-stream receipt
can occupy up to 128 KiB on the result volume. Only its digest crosses the completion
endpoint. PostgreSQL holds source and stream metadata, job lineage, quality counters,
content hashes and output references. Source media, arrays and full time series stay in
the private store.

[Prepare](PREPARE.md) resolves a successful or reused batch through the selected
revision and registered extraction IDs. Existing extraction-only reviews remain
restricted. An explicitly reviewed development version is required for feature jobs.

Keep #110 open through corrected v2 preparation, versioned model configuration, grouped
splits, seed-specific training, evaluation and registration. Require a verified complete
Dense + Attention path with no manual transfers, plus a compatible configuration fork,
before accepting the lifecycle. The sealed independent dataset stays closed.

### Drafts and existing revisions

Migration 012 adds a separate editable draft per experiment. Saving inputs rotates an
optimistic concurrency token, not the research revision number. Starting extraction or
explicitly reusing a verified batch freezes those inputs as an immutable revision.
Changing frozen inputs starts another draft; prior outputs remain pinned to their
original IDs. Rename updates only experiment metadata. Duplicate creates a separate
experiment and may inherit compatible verified work. Existing revisions (including
unused legacy revisions) are retained without rewriting, renumbering or deletion.
Revision history, the model registry and Compare read previous frozen revisions.
Apply the migration in an isolated rehearsal before upgrading an existing owner stack.
