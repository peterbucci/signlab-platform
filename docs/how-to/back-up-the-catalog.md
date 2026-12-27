# Back up and restore the catalog

The private stack keeps its state in two Docker volumes and one credential file. You need all three
together. A database dump covers metadata only.

| Keep | Contains |
| --- | --- |
| `signlab-studio-dev_catalog-data` | PostgreSQL metadata, jobs and events |
| `signlab-studio-dev_job-results` | Published receipts, features and checkpoints |
| `SignLab/studio-dev.json` | The passwords that match the catalog volume. See [where it lives](../reference/catalog.md#storage-and-credentials). |

## Restart safely

Stop and restart with `python tools/studio.py down` and `python tools/studio.py`. Both volumes and
queued jobs survive. If the credential file is missing, startup stops. Restore it from your
protected copy; do not create a new set against existing data.

A crash can leave an unregistered temporary or complete file in the results volume. Retain it for
inspection. Never infer success from a directory scan or overwrite an existing object.

## Back up

Get separate authorization first. Use PostgreSQL 17 `pg_dump -Fc` on the dedicated database and
retain its checksum, migration revision and matching credential recovery material securely. Copy the
matching results volume separately.

## Restore

Restore with `pg_restore --exit-on-error` into a new empty database, with the owner, reader and
dispatcher roles provisioned first. For a same-cluster rehearsal on a disposable environment, the
equivalent commands inside the PostgreSQL container are

```sh
pg_dump -U signlab -Fc -f /tmp/rehearsal.dump signlab
createdb -U signlab catalog_rehearsal
pg_restore -U signlab --exit-on-error -d catalog_rehearsal /tmp/rehearsal.dump
```

Use a fresh target and filename each time. Compare counts, source and artifact hashes,
reader permissions and migration history at the matching revision before switching
connections. Verify file hashes before trusting restored bytes. Never restore over the active catalog.

Independent private artifact backup and recovery remain with
[#11](https://github.com/peterbucci/signlab-platform/issues/11). To rehearse a dump and restore on
generated data, run the [isolated stack check](run-checks.md#private-studio-stack).
