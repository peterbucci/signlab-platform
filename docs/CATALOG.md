# Persistent experiment and artifact catalog

## Start and inspect

Run `python tools/studio.py` from the repository root with Docker Compose v2 and Linux
containers. See the [stack guide](STACK.md) for ports, independent builds and Windows
diagnostics. The one-shot `migrate` service prepares PostgreSQL 17 before the API starts.
The reader verifies the migration history on readiness. Studio's existing views still
use local plans and reviewed resources. The authenticated API is available independently.

| Resource | Lifetime and access |
| --- | --- |
| `signlab-studio-dev_catalog-data` | Docker named volume for PostgreSQL. Survives `python tools/studio.py down` and container recreation. Keep it private. |
| `SignLab/studio-dev.json` | Under Windows `%LOCALAPPDATA%` or `~/.local/share/` elsewhere. Contains independent random owner and reader passwords and a catalog bearer token. Keep it in the owner's private profile with restricted ACLs. POSIX mode 0600. |
| `signlab` | Owner used for migrations, operator imports and recovery. PostgreSQL has no host port. |
| `signlab_reader` | API login. SELECT on catalog projections, reviewed reports and migration history. No writes, raw configuration, source aliases or filesystem access. |
| `signlab_dispatch` | Execute only the [queue functions](JOBS.md). No direct table grants. |
| Worker | A separate token rotates on launch. It can offer reviewed sources and exchange tasks. It cannot query the catalog. |

Never publish the credential file, Compose environment dumps or database backups. If the
named volume already exists and the file is absent, startup stops. Restore the matching
secrets from the owner's protected copy. Do not initialize a second set against existing
data. The #18 scratch database had no domain data. The named volume starts fresh.
Use a dedicated local project and trusted Docker daemon. People with control of Docker can
inspect container environments. This is a single-operator deployment.

## Schema and invariants

[Migrations](../packages/storage/migrations) are numbered SQL files. The storage runner
serializes migration attempts using a transaction advisory lock and records version,
filename, LF-normalized SHA-256 and application time in `catalog_migration`.
A missing, reordered or edited migration stops startup. Add a numbered migration for a change,
update the API readiness version and test a fresh install and upgrade. Use a clean restore
of the previous revision for rollback. Preserve the original volume during recovery.

| Migration | Scope |
| --- | --- |
| [001](../packages/storage/migrations/001_catalog.sql) | Immutable references, datasets, experiment revisions, configurations, model and session identities |
| [002](../packages/storage/migrations/002_evidence.sql) | Reviewed aggregate reports, artifact observations and run summaries |
| [003](../packages/storage/migrations/003_lineage.sql) | Metadata projections, job associations and camera approval check |
| [004](../packages/storage/migrations/004_identity_guards.sql) | Frozen historical evidence, model and artifact pins, source consistency and historical job rejection |
| [005](../packages/storage/migrations/005_durable_jobs.sql) | Durable jobs, bounded attempts, ordered events and fenced synthetic publication |
| [006](../packages/storage/migrations/006_job_progress.sql) | Bounded progress samples, pruning watermark and scoped event replay |
| [007](../packages/storage/migrations/007_workspace.sql) | Reviewed raw versions, Studio revisions, extraction batches and stream membership |

```mermaid
flowchart TD
  A["Pseudonymous capture session"] --> B["Recording and labeled clip"]
  C["Dataset version"] --> B
  B --> D["Extraction"]
  D --> E["Preprocessing output"]
  F["Feature plan and grouped split"] --> E
  E --> G["Experiment revision"]
  G --> H["Training run"]
  I["Configuration and optional sweep"] --> H
  H --> J["Attempt and checkpoint"]
  J --> K["Registered model"]
  K --> L["Evaluation"]
  C --> L
  K --> M["Camera session"]
```

- A dataset and its versions have separate UUIDs. A #63 import derives an initial source
  identity from the ordered clip descriptors and their pinned source IDs. It preserves the
  full processed manifest fingerprint, recipe, split, statistics digest, code revision
  and output ID. Reusing clips under another plan preserves the source snapshot.
- The capture session carries only pseudonyms. Unknown labels, sessions, split metadata,
  permission IDs and quality may be null. An unknown permission never grants use.
  Keep identity mappings outside this catalog. Capture sessions describe source material.
  Camera sessions identify individual recognition or guided accuracy tests.
- A training run references a revision and configuration. Jobs and attempts have distinct
  IDs. An archived run carries its original identifiers and status. It has no synthetic
  job, attempt, approved bundle or inferred split. Historical timestamps preserve source
  wall time without inventing a time zone.
- A registered model pins an artifact and compatibility digest. A new camera session
  requires a verified, privately approved model. Multiple sessions may reuse it without
  another experiment. Live scores belong to accuracy sessions. Validation and independent
  evaluations use distinct scopes and pin a dataset version and protocol. The caller must
  check actual browser compatibility before use in #87.
- The #63 store owns file bytes. PostgreSQL stores registration IDs, kinds, expected
  SHA-256, byte counts, permitted uses, provenance and optional retention dates. Changes
  in verification state append observations. A missing or incompatible artifact retains
  its original identity. A historical availability label is evidence from the source,
  never proof of current local availability.

## Imports

The [owner command](../tools/catalog.py) reuses the checked archive projection and #8
verifier. Replaying it reconciles all fields, including each source fingerprint, status
and both source identifiers. A conflict aborts the transaction. Historical sweep IDs
group runs when present. An ungrouped record has its own experiment. The 464 rows include
457 succeeded, six failed and one historical running. No importer creates work.

The three pinned Studio reports cover architecture, landmarks and the model-by-input
grid. They remain development evidence, including the [model comparison limitations](research/classifiers-by-inputs-results.md).
The legacy `mamba` key identified a dense network. Historical data used a repeatedly
inspected split. Neither the archive nor a reviewed validation report establishes
independent or live accuracy. Changing a reviewed report requires explicit fingerprint
review. A new digest receives its own report identity.

To index an already approved [#63 manifest](../packages/storage/README.md), use Python
3.12+ and set `SIGNLAB_STORE` to the existing private store directory on the operator's
machine. Supply only its 64-character version digest to the launcher.

```sh
python tools/studio.py index VERSION_SHA256
```

The host uses the provider's registered roots, verifies each referenced file and sends
only the portable manifest and verification states over stdin to the owner container.
A malformed ID or unknown manifest fails before any insertion. After a verified #63
`remap`, run the same command to refresh observations. The API does no implicit file
checks. Rerun indexing after storage changes. Original files are never moved or rewritten.

## Read-only API

Use `Authorization: Bearer <SIGNLAB_CATALOG_TOKEN>` from a local operator client.
Browser origins are rejected. Responses use `Cache-Control: no-store`. For PowerShell
on Windows, this example reads the token locally without printing it.

```powershell
$state = Get-Content -Raw (Join-Path $env:LOCALAPPDATA 'SignLab/studio-dev.json') | ConvertFrom-Json
$headers = @{ Authorization = "Bearer $($state.SIGNLAB_CATALOG_TOKEN)" }
$base = 'http://127.0.0.1:8000/catalog'
Invoke-RestMethod -Headers $headers -Uri "$base/runs?status=failed&limit=10"
```

| Collection | Detail key and contents |
| --- | --- |
| `GET /catalog/runs` | Append the run UUID for source fingerprint, metrics and validity. Filter by `status`, `model` and case-insensitive `q` on display name or source IDs. |
| `GET /catalog/datasets` | Append the preprocessing UUID for source version, plan, split and output references. |
| `GET /catalog/artifacts` | Append the opaque #63 ID for expected digest, size and last verification state. |
| `GET /catalog/reports` | Append the report UUID for the reviewed aggregate. |

Each collection returns `items` and `next_cursor`. Use `limit` from 1 to 100 (default 25).
Pass the returned cursor as `after` with the same filters. Results use ascending immutable
keys. A null cursor ends the traversal. Each request observes its own database snapshot.
Identities and cursors are validated. Expect 401 for missing or incorrect credentials,
403 for browser origins, 404 for absent rows, 422 for malformed requests and 503 if the
database is unavailable. [OpenAPI](http://127.0.0.1:8000/openapi.json) describes the models.

## Restart, backup and recovery

Run `python tools/studio.py check` for an isolated rehearsal. It creates a unique project,
fresh test credentials and generated bytes outside the development volume. The test verifies
two imports, all 464 archive identities and fingerprints, no scheduled work, reader isolation,
pagination, invalid remapping, unavailable and changed bytes, approval and immutable pins.
It adds a lineage fixture, two evaluation scopes and two camera sessions, then runs the
[queue checks](JOBS.md) including two seed-specific synthetic runs. It dumps
the database in custom format, recreates the containers, restores into a new database and
compares every application table. The three additional runs are fixtures. No research
directory is mounted or backed up. Only the test project removes its own test volumes.

For a separately authorized backup, use PostgreSQL 17 `pg_dump -Fc` on the dedicated
database and retain its checksum, migration revision and matching credential recovery
material securely. Restore with `pg_restore --exit-on-error` into a new empty database,
with the owner, reader and dispatcher roles provisioned first. For a same-cluster rehearsal on a
disposable environment, the equivalent commands inside the PostgreSQL container are

```sh
pg_dump -U signlab -Fc -f /tmp/rehearsal.dump signlab
createdb -U signlab catalog_rehearsal
pg_restore -U signlab --exit-on-error -d catalog_rehearsal /tmp/rehearsal.dump
```

Use a fresh target and filename each time. Compare counts, source and artifact hashes,
reader permissions and migration history at the matching revision before switching
connections. Never restore over the active catalog. A metadata dump cannot restore
research bytes. Independent private artifact backup and recovery remain with #11.

## Next step

See [durable jobs](JOBS.md) for attempt fencing, receipt verification and [progress recovery](MONITOR.md). [Studio](INTAKE.md) lists raw versions independently of the processed dataset projection.
