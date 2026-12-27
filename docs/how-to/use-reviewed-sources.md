# Use reviewed private sources

Two tasks bring approved private material into the private stack. Both leave the original files in
place.

- [Offer private recordings to Studio](#offer-private-recordings-to-studio) so an experiment can use them.
- [Index a reviewed artifact version](#index-a-reviewed-artifact-version) so its files can be looked up.

## Offer private recordings to Studio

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

Studio lists the source as **Awaiting review** under [Datasets](http://127.0.0.1:5180/#datasets). See the
[input limits](../reference/studio-dataset.md#input-limits) for accepted files. The example grants
extraction only. Feature building needs a separately reviewed
[development version](../reference/studio-prepare.md#data-and-scientific-boundaries).

## Index a reviewed artifact version

Add an already approved [storage manifest](../../packages/storage/README.md) to the catalog so its
artifacts can be looked up.

1. Use Python 3.12+ and [start the stack](run-the-private-stack.md).
2. Set `SIGNLAB_STORE` to the existing private store directory on the operator's machine.
3. Supply only the manifest's 64-character version digest to the launcher.

```sh
python tools/studio.py index VERSION_SHA256
```

The host uses the provider's registered roots, verifies each referenced file and sends
only the portable manifest and verification states over stdin to the owner container.
A malformed ID or unknown manifest fails before any insertion. After a verified storage
`remap`, run the same command to refresh observations. The API does no implicit file
checks. Rerun indexing after storage changes. Original files are never moved or rewritten.
