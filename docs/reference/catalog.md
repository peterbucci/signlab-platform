# Catalog

The private stack keeps experiment, dataset, model and artifact metadata in PostgreSQL 17. The files
themselves live in the [artifact store](../../packages/storage/README.md).

- [Start the stack](../how-to/run-the-private-stack.md) and
  [back it up](../how-to/run-the-private-stack.md#back-up-and-restore)
- [Index a reviewed artifact version](../how-to/use-reviewed-sources.md#index-a-reviewed-artifact-version)
- [Jobs, leases and events](jobs.md)

## Storage and credentials

| Resource | Lifetime and access |
| --- | --- |
| `signlab-studio-dev_catalog-data` | Private Docker volume. Survives `python tools/studio.py down`. |
| `SignLab/studio-dev.json` | Random passwords and the catalog token, under `%LOCALAPPDATA%` on Windows or `~/.local/share/` elsewhere. Readable only by its owner. |
| `signlab` | Database owner, used for migrations, imports and recovery. PostgreSQL has no host port. |
| `signlab_reader` | API login. Reads catalog views only, with no writes, raw configuration or file access. |
| `signlab_dispatch` | Runs the [queue functions](jobs.md) only, with no table access |
| Worker | Has a token that changes at each launch and cannot query the catalog |

Never publish the credential file, Compose environment dumps or database backups. Anyone who controls
Docker can read container settings, so use a trusted machine. If the volume exists but the file is missing,
startup stops. Restore the file from your backup rather than creating a new one.

## Schema and rules

[Migrations](../../packages/storage/migrations) are numbered SQL files. A missing, reordered or edited one
stops startup. For a change, add a new migration, update the version the API expects and test both a fresh
install and an upgrade.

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

- Capture sessions hold pseudonyms only. Keep identity mappings elsewhere. An unknown permission never
  allows use.
- Published records never change. Verification results are added as new observations, and a missing file
  keeps its original identity.
- A camera session needs a verified, privately approved model. Several sessions can use the same one.
- Validation and independent evaluations are separate and pin their dataset version and protocol.
- Archived runs keep their original IDs, status and times. They have no job, attempt or approved model.

## Imports

The [import command](../../tools/catalog.py) loads the 464 archive records (457 succeeded, six failed and
one running) and three reviewed Studio reports. Running it again checks every field, and any conflict
cancels the import. It never creates work. Changing a report needs a fingerprint review.

These records are development evidence from a split that was inspected many times. They do not show
independent or live accuracy. The old `mamba` key is a dense network, not Mamba.

## Read-only API

Send `Authorization: Bearer <SIGNLAB_CATALOG_TOKEN>` from a local client. This reads the token without
printing it.

```powershell
$state = Get-Content -Raw (Join-Path $env:LOCALAPPDATA 'SignLab/studio-dev.json') | ConvertFrom-Json
$headers = @{ Authorization = "Bearer $($state.SIGNLAB_CATALOG_TOKEN)" }
$base = 'http://127.0.0.1:8000/catalog'
Invoke-RestMethod -Headers $headers -Uri "$base/runs?status=failed&limit=10"
```

| Collection | Add an ID for |
| --- | --- |
| `GET /catalog/runs` | One run's fingerprint, metrics and validity. Filter with `status`, `model` or `q` (name or source ID). |
| `GET /catalog/datasets` | One dataset's source version, plan, split and outputs |
| `GET /catalog/artifacts` | One file's digest, size and last verification |
| `GET /catalog/reports` | One reviewed report |

Each list returns `items` and `next_cursor`. Set `limit` from 1 to 100 (default 25) and pass the cursor as
`after` with the same filters. A null cursor means the end.

| Status | Meaning |
| --- | --- |
| 401 | Missing or wrong token |
| 403 | Request from a browser origin |
| 404 | No such record |
| 422 | Malformed request |
| 503 | Database unavailable |

[OpenAPI](http://127.0.0.1:8000/openapi.json) describes the models.
