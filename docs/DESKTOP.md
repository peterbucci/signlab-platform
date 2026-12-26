# Local Studio for Windows · #140 review build

Double-click **SignLab Studio.cmd** in the root of the trusted checkout. Use the Windows account that owns the local Studio project. The first launch offers to install the pinned Electron runtime. Allow time for setup. The app opens the existing production React interface, checks services and signs in locally. Launching it again focuses the existing window. The regular browser URL still uses explicit pairing.

## Setup and recovery

- This source build expects Windows x64, Python 3.11+ on PATH (including pythonw), Docker Desktop in Linux mode, Compose 2.20+ and the local Docker named pipe. Start Docker Desktop if Studio asks. No elevation or Docker TCP listener is required. If the production UI is absent, the launcher offers an npm install and build using Node 24 (tested toolchain 24.20.0 and npm 11.19.0). Rebuild after changing frontend sources. A source checkout is part of the trust boundary.
- First setup needs network access for missing components. Electron 45.8.2 comes from the official Windows x64 release with a pinned archive SHA-256. **Install service images** is for a new local project only. It pulls PostgreSQL and builds the repository images. Allow several GB in Docker Desktop. Existing projects keep their own images and containers. Normal starts disable image pulls, builds and container recreation.
- **Studio → Check local dependencies** checks service health, worker package versions and the hand and pose files against the task lock. Missing video detectors can be installed explicitly with internet access. Corrupt files require owner recovery. The generated sample uses raw landmarks and needs neither video assets nor a network connection after setup.
- **Studio → Reconnect to services** rechecks the stack and local session. Use it after Docker restarts or when a worker has stopped. Saved jobs remain managed by the queue. Unsaved edits can be lost on reload. Stop conflicting applications on ports 5180 and 8000. Do not change Docker permissions to work around a managed shell restriction.
- Closing gives a choice. **Keep services running** allows background work. **Stop services and exit** checks for queued and active jobs and refuses if busy or unable to verify idleness. Do this only when no other clients are submitting work. The check and Compose stop are separate operations. Cancel through Jobs & lineage or wait for completion. A later launch starts services again. Never remove volumes or regenerate credentials for recovery.
- The Compose project remains `signlab-studio-dev`. Preserve both named volumes (`catalog-data` and `job-results`), the matching owner profile under LocalAppData/SignLab and the Electron profile under AppData/SignLab Studio. An incomplete service set, private intake mount, unexpected port, partial volume set or unreadable profile requires owner attention. The launcher does not scan research folders, recover backups or reset storage.

## Updating an existing source checkout

This revision requires catalog migrations 012 (editable drafts) and 013 (builds
without a preview). The launcher reuses installed services and an existing frontend
bundle. Restarting alone can leave both on an earlier version.

For a developer upgrade, finish active work, close Studio and preserve the existing
owner profile and both named volumes. Verify a restorable backup before upgrading
a catalog you need to keep. From the repository root on the intended revision,
run `npm --prefix apps/studio ci`, `npm --prefix apps/studio run build` and
`python tools/studio.py up`. The last command rebuilds the service images and
applies the append-only catalog history. Reopen **SignLab Studio.cmd** and check
saved experiments, revision history and previous reports. If startup fails, keep
the volumes and profile intact and inspect the service health and migration logs.
An older API will reject the newer catalog.

Use `python tools/studio.py check` for a separate generated-data rehearsal including
an upgrade from 011, restart and database restore. This does not upgrade the owner's project.

## Camera Lab in the source build

Reopen Studio after a desktop update. Open **Camera lab** and choose **Start camera tools** if the local service is off. This starts only the loopback server. Choose a tool to open it in the default browser. Camera access stays under browser control. Stop capture in the browser before closing Studio. Studio stops only the helper it launched.

- On a fresh checkout, install the separate camera dependencies once with `npm --prefix apps/demo ci` from the repository root. Studio uses its bundled runtime to start the helper. It never downloads model files or starts recording.
- **Preview only** supports the camera preview and Record & annotate. Predictions, Accuracy test and Saved attempts require a verified local browser model and hand detector. See the [local recognition setup](../apps/demo/README.md). Restart the helper after adding assets. Studio checkpoints are still separate.
- **Check again** refreshes availability. If another service or an older launcher occupies port 4176, close it first. The desktop recognizes the current launcher's status header and refuses unknown responses and redirects. This check detects incompatible services, not the identity of an untrusted local process.
- Full integration and saved session management belong to #87. The browser version of Studio still needs a separately started recognition app.

## Try a sample without a terminal

1. From the native **Studio → Developer tools → Create sample experiment** menu, confirm the generated sample. The local worker offers the deterministic **Five signs development** raw fixture. Studio registers it if needed and opens a separate generated experiment. A pending creation ID survives a lost response. Each deliberate new sample gets a new experiment. No training starts on creation. Reopen the desktop app after native menu changes; reloading only updates the frontend.
2. Click **Register landmarks**. Wait for 21 hand streams. Open Prepare, keep **A · Corrected desktop v2** and click **Build features**. Expect 15 training, 5 validation and one excluded short example. To inspect a clip first, expand **Preview transformations**, select a clip and click **Run preview**.
3. Open Model. Keep Dense + Attention, seed 42 and the 30 epoch limit. Save the configuration. Open Train, select **Start training** once and watch the persisted run. Reconnect and confirm the job ID stays the same. Early stopping can end training before epoch 30.
4. Open Evaluate. Verify **generated-a**, four unseen groups and the registered checkpoint. Approve this generated protocol and click **Freeze and evaluate**. The existing evaluation worker derives independent inputs from the frozen generated protocol. No research test set is needed.
5. Open registration. Record the experiment, model, checkpoint and report IDs. Stop when idle, reopen Studio and verify the same IDs and metrics without running another job. All scores here measure infrastructure behavior on generated inputs only.

## Desktop reconciliation review

Open the source launcher from the PR checkout. The separate browser stack can still serve an older image. Use **View → Workspace size** to choose 1024 × 768, 1280 × 800, 1440 × 900 or 1920 × 1080. These are target content sizes in logical pixels. Larger targets use Electron zoom to fit the usable display, with possible rounding from Windows scaling. Reset zoom after reviewing. A window resize, unlike a reload, preserves draft state.

- Open a name in Experiments for Dataset, or Resume for the first unfinished stage. View results reopens Registration. The solid stage is the current view. Checks mark completed stages. A blocked next step can open for an explanation. Editing a plan or model does not overwrite stored versions.
- Dataset shows the version and approved use. Save changes and open Extract to register or reuse streams. Inspect the frame coverage and expand a clip for its identifiers. The catalog supplies counts rather than coordinate geometry. Prepare provides the verified transformation preview. Feature plans stores reusable local versions.
- Check the selected run and epoch curves in Train. Evaluate separates a saved report from the setup for another generated protocol. Register summarizes the automatic private registration. Expand **Registered identities** and open **Experiment actions → Data lineage** to verify records after a restart.
- Filter Datasets and Model registry to inspect one record at a time. Compare uses compatible stored reports. Historical validation studies remain available through direct links (`#results`, `#landmarks`, `#grid`). In Jobs & lineage, select a job, switch between key events and all events, and expand attempt and lineage identifiers. Copy only to trusted private destinations.
- In the isolated stack check, the populated browser test traverses the seven stages, seven sidebar destinations and a historical study link at all four sizes after a generated evaluation. This complements Windows testing. Neither CI nor generated scores imply owner acceptance or measured sign recognition accuracy.

## Trust and verification

The sandboxed renderer uses the same Vite bundle, with schema validators compiled at build time. Its isolated origin can read only the application assets and the existing monitor routes. A narrow preload exposes setup, start, generated sample and camera tool actions. No generic IPC, filesystem or process access is exposed. Camera permissions stay denied in the shell. The main process checks availability before opening one of five fixed loopback destinations. Run `node --test desktop/camera.test.cjs` to verify the launcher.

The local owner profile and Docker Desktop account must be trusted. A user with Docker control already controls these services. A short-lived proof derived from the existing owner credentials travels over private pipes to the checked API container. FastAPI issues its normal session. The main process retains it in memory and renews on use after eleven hours or once on an authorization rejection. The renderer receives neither secret. No credentials are sent to a host listener. Ambiguous requests are never automatically replayed by the bridge. Per-request Docker exec adds latency. The ordinary browser, service worker and operator paths remain separate.

Run `python -B -m unittest discover -s tests` and `node --test desktop/transport.test.cjs` for launcher checks. Run Studio's build, tests and browser checks in apps/studio. These checks do not qualify an installed desktop. #143 owns final offline packaging, clean-machine installation, signing, updates and release verification. Keep #140 open for Windows owner review.
