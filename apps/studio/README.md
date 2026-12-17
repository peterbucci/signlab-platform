# Studio feature plans

Studio runs on your computer. Open `apps/studio` with Node 24.20.0 and npm 11.19.0.

```sh
npm ci
npm run dev
```

Visit [http://127.0.0.1:5180](http://127.0.0.1:5180). After installation, editing and preview
inspection work offline. The browser loads no ML runtime and sends no recordings or landmarks.

## Try a plan

1. Start with **A** for corrected desktop v2 or **v1** for live desktop v1. For a wrist trajectory
   relative to the shoulders, choose **A-body**. Clone a preset or saved version and name the draft.
2. Add, change or move groups. For a custom position group, append landmarks from the selector or
   edit the comma-separated list. Open **Model input** to inspect streams, timing, channel order,
   mask requirements and the SHA-256 fingerprint. Changing just the name preserves the digest.
3. **Save version** appends a snapshot to this browser's local storage. Version numbers follow save
   order across all plans. **Archive** and **Restore** change visibility in the picker. Edits only
   affect the draft until saved. Clearing site data removes local history.
4. **Export plan JSON** writes the expanded recipe without its local name or version number. Follow
   the [feature plan guide](../../docs/FEATURE_PLANS.md) to run the worker on an authorized sample.
   Save the preview JSON and choose it under **Worker preview** to check shapes, counts, excluded
   clips and estimated storage. Run the batch from the worker after review.

Studio compares each preview against the current plan digest, ordered channels, streams, shape,
counts and size estimate. This checks consistency. Use output from your own trusted worker for the
sample's provenance and permissions. Studio keeps preview data in memory and drops it when you
change the recipe. The worker verifies input access, model requirements and cache identity.

## Checks

Run these commands from `apps/studio`. The browser test serves the built app on loopback.

```sh
npm ci
npm run format:check
npm run lint
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:browser
```

Vitest compares every preset with
[generated Python layouts](../../packages/contracts/features/layouts.json) and exercises invalid
geometry, preview mismatches and version history. The Chromium test checks export, preview import,
persistence, mobile width and accessibility using synthetic counts.
