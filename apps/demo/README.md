# SignLab browser demo

Use Node.js 24.20.0 and npm 11.19.0. From the repository root, run the following commands.

```sh
cd apps/demo
npm ci
npm run demo
```

Open the printed loopback URL (normally `http://127.0.0.1:4176/`). Choose **Start camera** and allow
video access. **Stop camera** releases the camera. Press Ctrl+C in the terminal to stop the server.
Use `npm run demo -- --port=4177` if the default port is busy.

On a clean checkout, **Preview only** lets you check camera access without making predictions. For
UI development with Vite hot reload, use `npm run dev`. Neither mode requires Python or a research
API.

## Enable local recognition

The development bundle is for local evaluation only. The launcher looks for
`artifacts/story37-parity-bundle/manifest.json` and the files it lists under the repository root.
Keep the entire bundle private. To use another location, pass the directory containing the manifest
from `apps/demo` with `npm run demo -- --bundle-root="<bundle-directory>"`.

With a valid bundle, the launcher looks for `hand_landmarker.task` and `pose_landmarker_lite.task`
in the repository's `artifacts/mediapipe/` directory. It can download missing tasks from the
[pinned sources](resources/mediapipe-tasks-1.0.1.lock.json) during setup. For offline setup after
installing dependencies, supply both directories explicitly.

```sh
npm run demo -- --bundle-root="<bundle-directory>" --task-root="<task-directory>"
```

Replace the placeholders with absolute paths or paths relative to `apps/demo`. The same settings are
available through `SIGNLAB_BUNDLE_ROOT` and `SIGNLAB_TASK_ROOT`.

Missing inputs leave the demo in preview mode. An integrity failure stops startup. Restore the
original files and restart without changing the pinned hashes. Look for **Recognition** before
trying a gesture. The browser can cache verified bundles for reuse. Clear site data on a shared
device after testing.

## Verify from `apps/demo`

Run the public checks in order. The browser tests use Playwright Chromium and a generated camera.

```sh
npm run format:check
npm run lint
npm run typecheck
npm test
npm run test:staging
npm run build
npx playwright install chromium
npm run test:browser
```

The build checks the model-free `dist/` output. The browser smoke test exercises permission denial,
retry, stop and navigation. With the private assets available, also run the following check.

```sh
npm run test:local -- --bundle-root="<bundle-directory>" --task-root="<task-directory>"
```

This check starts its own server and exercises tamper rejection, cache recovery, worker cleanup and
network isolation. MediaPipe processes generated frames. The ONNX worker receives a separate
synthetic landmark sequence with an expected decision of `yes`. Assess real gesture accuracy and
latency separately using the [performance protocol](../../docs/PERFORMANCE.md).

### Stress worker scheduling

With the same local assets in the default directories or set through the environment variables
above, run `node browser/scheduling.mjs`. This Chromium check uses the real workers with synthetic
pixels and controlled timestamps. It repeats 24 callbacks at 50 ms source intervals, first idle and
then toggling the React mirror control on every callback. Holding each initial worker reply for a
burst of six inputs forces eight processed and sixteen replaced frames per pass. The check also
stops with both slots full, restarts and delivers a stale reply. Worker time excludes the injected
delay. The transport estimate includes it. Use these counts to verify scheduling only.

## Measure camera performance

Run `npm run --silent benchmark:reference -- --pairs=1 --seconds=3` for a short check with the
verified local model. Leave out both options for three cold/warm pairs of 60 seconds each. The
[benchmark guide](../../docs/PERFORMANCE.md) explains the simulated camera, optional approved video,
separate synthetic classifier test and timing fields. Both normal demo modes leave the benchmark
recorder disabled.
