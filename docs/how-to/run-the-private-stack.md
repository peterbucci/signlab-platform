# Run the private Studio stack

Start Studio, the API, PostgreSQL and two workers on your computer with Docker. On Windows you can also
[run Studio as a desktop app](run-the-desktop-app.md).

## Start

You need Python 3.10+ and Docker with Compose v2 and Linux containers.

1. In your usual terminal, check that Docker answers. Continue when it prints `linux` and a version. If
   not, see [Fix a failed start](#fix-a-failed-start).

   ```powershell
   docker compose version
   docker info --format '{{.OSType}} {{.ServerVersion}}'
   ```

2. Stop any dev server on ports 5180 and 8000.
3. From the repository root, start the stack.

   ```powershell
   python tools/studio.py
   ```

The first build needs network access and downloads TensorFlow. The launcher returns when all five services
are healthy, and queued work resumes. Private folders are mounted only when `SIGNLAB_INBOX` is set. Leave
it unset unless you are
[offering reviewed recordings](use-reviewed-sources.md#offer-private-recordings-to-studio).

To check later, run

```powershell
Invoke-RestMethod 'http://127.0.0.1:8000/health'
docker ps --filter 'label=com.docker.compose.project=signlab-studio-dev' --format 'table {{.Names}}\t{{.Status}}'
```

Expect `api` and `postgres` to read `ok` and five healthy containers: `studio`, `api`, `postgres`, `worker`
and `trainer`.

## Connect a browser

Run `python tools/studio.py pair` in an interactive terminal. Open
[Studio](http://127.0.0.1:5180/#experiments) and paste the code within five minutes. Then follow
[your first Studio experiment](../tutorials/first-studio-experiment.md).

The **Camera lab** tools [start separately](enable-local-recognition.md) on port 4176.

## Stop

Run `python tools/studio.py down`. The catalog, queued jobs and outputs are kept.

## Fix a failed start

| Symptom | Next step |
| --- | --- |
| Docker reports access denied | Use your regular, non-admin terminal. Check the signed-in Docker Desktop user and `docker context show`. Do not change permissions or reset Docker. |
| Engine offline or pipe missing | Start Docker Desktop and wait for the Linux engine. |
| Port in use, or the editor loads without jobs | Stop the other server on 5180 or 8000. `docker compose ls` lists running projects. |
| A health check fails | Look at the container in Docker Desktop, fix the cause and start again. |
| `Catalog volume exists` | Stop. Restore the matching credential file from your backup. Do not recreate it or remove volumes. |

Never reset the database, results volume or credentials to work around an access error.

## Back up and restore

Back up before an upgrade. You need all three of these together. A database dump covers metadata only.

| Keep | Contains |
| --- | --- |
| `signlab-studio-dev_catalog-data` | PostgreSQL metadata, jobs and events |
| `signlab-studio-dev_job-results` | Receipts, features and checkpoints |
| `SignLab/studio-dev.json` | The passwords that match the catalog. See [where it lives](../reference/catalog.md#storage-and-credentials). |

**Back up.** Get authorization first. Run PostgreSQL 17 `pg_dump -Fc` on the catalog and keep the dump's
checksum, its migration version and the credential file somewhere secure. Copy the results volume
separately.

**Restore.** Create the owner, reader and dispatcher roles, then restore into a new, empty database. Never
restore over the active catalog. To rehearse on a disposable environment, run this inside the PostgreSQL
container with a fresh name each time.

```sh
pg_dump -U signlab -Fc -f /tmp/rehearsal.dump signlab
createdb -U signlab catalog_rehearsal
pg_restore -U signlab --exit-on-error -d catalog_rehearsal /tmp/rehearsal.dump
```

Before switching over, compare counts, hashes, reader permissions and migration history, and verify the
restored files. If a crash left stray files in the results volume, keep them for inspection. They do not
mean a job succeeded. The [isolated stack check](run-checks.md#private-studio-stack) rehearses all of this
on generated data. [#11](https://github.com/peterbucci/signlab-platform/issues/11) tracks backups of
private artifacts.

## Related

- [Services, limits and settings](../reference/commands.md#private-stack-services)
