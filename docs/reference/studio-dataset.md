# Studio datasets and extraction

What Studio's Dataset and Extract stages accept, store and expose. For the steps, see
[your first Studio experiment](../tutorials/first-studio-experiment.md) or
[offer private recordings](../how-to/use-reviewed-sources.md#offer-private-recordings-to-studio).

## Input limits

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

## Interfaces

[Migration 007](../../packages/storage/migrations/007_workspace.sql) adds restricted functions.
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

Existing extraction-only reviews remain restricted. An explicitly reviewed [development
version](studio-prepare.md#data-and-scientific-boundaries) is required for feature jobs. No draft,
cache entry or successful extraction implies a trained model or a valid evaluation.

## Drafts and revisions

Migration 012 adds a separate editable draft per experiment. Saving inputs rotates an
optimistic concurrency token, not the research revision number. Starting extraction or
explicitly reusing a verified batch freezes those inputs as an immutable revision.
Changing frozen inputs starts another draft; prior outputs remain pinned to their
original IDs. Rename updates only experiment metadata. Duplicate creates a separate
experiment and may inherit compatible verified work. Existing revisions (including
unused legacy revisions) are retained without rewriting, renumbering or deletion.
Revision history, the model registry and Compare read previous frozen revisions.

Rehearse the migration in an [isolated check](../how-to/run-checks.md#private-studio-stack) before
upgrading an existing stack.
