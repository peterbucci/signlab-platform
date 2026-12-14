# Compare landmark tracking

Run from `apps/demo` with the [verified local bundle](../README.md). The benchmark uses a generated
camera. It cannot measure recognition quality without approved continuous signing sessions.

```sh
npm run --silent benchmark:reference -- --hand-only --pairs=1 --seconds=3
npm run --silent benchmark:compare -- --contrast=pose
```

The comparison runs three rounds by default. Each round runs a cold and warm pair per configuration
with 60 seconds of steady input per pass. The order alternates between rounds. Use `--visible` for a
separate visible-browser series. Supply `--video=<approved-local.y4m>` to run the same additional
source in each configuration. Keep the video and annotations private. The comparison prints only
aggregate results and checks the browser, bundle and per-configuration build identities.

## Hand-only trial

Only `--hand-only` skips staging, downloading and instantiating the pose task. The runner checks the
reviewed model and feature plan before allowing that change. The full CPU pipeline remains the local
demo default. Both paths retain the same two hand slots and six named anchors. The experimental path
marks every body anchor absent and records zero pose time. This clears the body availability mask.
The classifier receives the unchanged 126 hand-local features per step.

Run `npm test -- candidateParity liveRecognitionReplay mediapipeRuntime landmarkModelAssets` and
`npm run test:staging` for synthetic parity, model selection and loading checks. These compare
identical hand inputs with visible and absent shoulders, mirrored cases, missing hands, event
timing, a target prediction and a forced other-class decision. A pose exception in full mode
invalidates that observation. Hand-only mode cannot incur that failure, so real sequences and timing
can still differ.

Follow the [performance protocol](../../../docs/PERFORMANCE.md) to score matched, complete sessions
at real speed. Track per-prompt recall, extra misses, duplicates, false activations, back-to-back
failures, label and boundary agreement and annotated end-to-visible latency alongside frame loss and
worker time. Exclude truncated or looped comparisons. Missing evidence leaves the decision
inconclusive. Keep full CPU as the fallback.

## Delegate trial

```sh
npm run --silent benchmark:reference -- --gpu --pairs=1 --seconds=3
npm run --silent benchmark:compare -- --contrast=delegate
```

The comparison checks that both arms use the same build. Both use full tracking unless `--hand-only`
is supplied for the entire delegate comparison. The ONNX classifier stays on WASM. Run a separate
series for `--visible`. Compare like-for-like development sessions and device conditions. Changing
camera settings requires a separate test.

The worker explicitly requests the MediaPipe GPU delegate with an independent WebGL2 canvas for each
task. It rejects missing WebGL2 support, major performance caveats and recognized software
renderers. A live canvas does not establish which kernels ran on the GPU. The pinned Tasks API
exposes no delegate getter, so a successful request reports `delegate: "unverified"`. Rule out
silent fallback with an independent device trace before recommending acceleration. Do not publish
renderer identifiers or profiles.

An unsupported context, initialization failure or lost context invalidates the trial. The benchmark
requires camera shutdown and makes one three-second CPU retry in a fresh context. It reports
`signlab-browser-unavailable/1` with the reason, separate CPU startup cost and frame counts, and no
GPU samples. An unsuccessful retry fails the command. The benchmark never promotes a profile. Use
`npm test -- benchmarkGpu` to exercise unavailable acceleration, software rendering, partial
initialization, mid-frame context loss and CPU restart.
