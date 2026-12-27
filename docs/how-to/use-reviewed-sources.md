# Index a reviewed artifact version

Add an already approved [storage manifest](../../packages/storage/README.md) to the catalog so its
artifacts can be looked up. To offer private recordings to Studio, see
[reviewed private sources](../INTAKE.md#reviewed-private-sources).

1. Use Python 3.12+ and [start the stack](../STACK.md).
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
