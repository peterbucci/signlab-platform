# Benchmark the browser

Measure how well the camera pipeline keeps up. The benchmark uses a generated camera by default, so
it says nothing about accuracy. See the [performance reference](../reference/performance.md) for
the workloads, report fields and proposed budgets.

## Time one model

From `apps/demo`, install the [demo prerequisites](enable-local-recognition.md) and provide an original desktop export and the hand tracking file. Stop unrelated jobs before collecting a baseline. The runner starts and closes its own temporary loopback server. It uses a simulated camera and never requests access to a physical webcam.

```sh
npm run --silent benchmark:reference -- --pairs=1 --seconds=3
npm run --silent benchmark:reference
```

The first command checks setup. The second runs three cold/warm pairs with at least 60 seconds of input per pass. Each cold pass creates a fresh browser context. Its warm partner opens a new page in the same context. Each pass downloads and verifies the selected desktop model once. Add `--model=desktop-tcn` or `--model=desktop-lstm` to select a different checkpoint. HTTP caching is disabled during request inspection. The page goes offline after worker startup. Run types stay separate in the JSON printed to standard output.

Use `--visible` for a separate visible-browser series. Use `--video=<approved-local.y4m>` to include
an approved 640 x 480, 30 FPS file.

## Compare models

All three classifiers consume the same 30 x 126 input format. The camera uses CPU tracking for one
hand at a 30 FPS target.

```sh
npm run --silent benchmark:compare -- --pairs=1 --seconds=3
npm run --silent benchmark:compare -- --model=desktop-dense --model=desktop-lstm
```

Comparison requires at least two installed exports and rotates the first model in each round. The
defaults are three rounds of cold and warm passes lasting 60 seconds each. The runner checks model
and build digests and reports each model separately. A separate worker measures a fixed synthetic
clip after five warmups.

## Compare real signing

- Score annotated development recordings at their native rate with
  [the replay runner](replay-saved-gestures.md). Use 30 FPS for desktop qualification.
  Keep older 20 FPS sessions separate. Keep recordings and annotations private.
- For a live comparison, use the [guided recognition test](test-recognition-accuracy.md).
  It uses the same detected clip for every installed model. Benchmark each model separately to
  measure the cost of running it alone.

The [historical tracking trials](https://github.com/peterbucci/signlab-research/blob/main/records/performance-history.md#hand-only-trial-43) used a
different classifier, input contract and camera rate. Their pose and delegate flags are retired.

Ordinary demo builds leave performance tracing disabled.
