# Compare original desktop models

Run from `apps/demo` with [verified local exports](../README.md#prepare-the-private-exports). The
camera uses CPU tracking for one hand at a 30 FPS target. All three classifiers consume the same 30
x 126 input format. A generated camera measures frame processing with no person present. A separate
worker measures a fixed synthetic clip after five warmups.

```sh
npm run --silent benchmark:reference -- --model=desktop-tcn --pairs=1 --seconds=3
npm run --silent benchmark:compare -- --pairs=1 --seconds=3
npm run --silent benchmark:compare -- --model=desktop-dense --model=desktop-lstm
```

Comparison requires at least two installed exports and rotates the first model in each round. The
defaults are three rounds of cold and warm passes lasting 60 seconds each. The runner checks model
and build digests and reports each model separately. A warm pass uses a new page in the same
context. Both pages fetch and verify their selected model once.

Use `--visible` for a separate visible-browser series. Use `--video=<approved-local.y4m>` to include
an approved 640 x 480, 30 FPS file. Score annotated development recordings at their native rate with
[the replay runner](../README.md#measure-a-reviewed-development-session). Use 30 FPS for desktop
qualification. Keep older 20 FPS sessions separate. Keep recordings and annotations private.

For a live comparison, open **Evaluation** and choose
[Guided Recognition Test](../README.md#guided-accuracy-test). This uses the same detected clip for
every installed model. Benchmark each model separately to measure the cost of running it alone.

The [historical tracking trials](../../../docs/PERFORMANCE.md#hand-only-trial-43) used a different
classifier, input contract and camera rate. Their pose and delegate flags are retired.
