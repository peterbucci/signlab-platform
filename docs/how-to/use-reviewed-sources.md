# Use reviewed private sources

Bring approved private material into the private stack. The original files stay in place.

## Offer private recordings to Studio

Use a dedicated folder outside Git that holds only development material. Never point the stack at an
unreviewed research folder or a sealed evaluation split. Confirm that extraction is permitted first. Use
an alias for the dataset and opaque group keys, never participant names.

Put one `review.json` in that folder. Use either `raw` or `video` for the whole file, and the real
lowercase SHA-256 for each clip.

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

Keep `SIGNLAB_INBOX` set to the same folder when you restart, and run the launcher again if it changes.
The folder is mounted read-only in the worker. Keep the originals there with the same checksums if you
want to extract again.

Studio lists the source as **Awaiting review** under [Datasets](http://127.0.0.1:5180/#datasets). See the
[input limits](../reference/studio-dataset.md#input-limits). This example permits extraction only.
Building features needs a separately reviewed
[development version](../reference/studio-prepare.md#data-and-scientific-boundaries).

## Index a reviewed artifact version

Add an approved [storage manifest](../../packages/storage/README.md) to the catalog so its files can be
looked up.

1. Use Python 3.12+ and [start the stack](run-the-private-stack.md).
2. Set `SIGNLAB_STORE` to the existing private store.
3. Pass the manifest's 64-character version digest to the launcher.

```sh
python tools/studio.py index VERSION_SHA256
```

Every file is verified before anything is added. Run the same command again after a storage `remap` or any
other storage change.
