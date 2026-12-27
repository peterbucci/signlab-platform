# SignLab browser demo

Use Node.js 24.20.0 and npm 11.19.0. From the repository root, run the following commands.

```sh
cd apps/demo
npm ci
```

## Visitor site

Run `npm run dev` and open the printed URL. Use **Menu** on a narrow screen.

For a guided tour of each page, follow [Take a first look](../../docs/tutorials/first-look.md).

The storyboard in `src/public/StudioTour.tsx` reserves the video area on Overview and Studio. Keep
it as the accessible fallback when a cleared recording, captions and transcript are ready. Review
media permissions, release allowlists and content security policy before adding any asset.

The [public study export](../../docs/research/public-study-export.md) describes the reviewed #100
fields and regeneration checks. Both charts use the same bundled JSON. Builds need only this app and
its locked dependencies. No experiment archive or private Studio state ships here.

Run `npm run build` to generate and check the visitor site in `dist/`. Only the contents of this
directory belong in a static preview. Keep the development server, local tools and private assets
off public hosts. Installing models locally leaves this output unchanged.

For a local offline preview, run `node node_modules/vite/bin/vite.js preview --host 127.0.0.1` after
building. The three static files can be served without internet access. Once loaded, every internal
route works with networking disabled. A reload still needs the static host. External source and
protocol links need internet access. There is no service worker or persistent cache.

For a release rehearsal, use the
[static release guide](../../docs/how-to/rehearse-the-static-release.md). With Playwright Chromium
installed and OpenSSL on PATH, run `npm run release:check -- --output=../../../review-90` from this
directory in a disposable checkout. Choose a fresh output folder outside the repository. Run
`npm run release:verify -- ../../../review-90/site` before handoff. Neither command publishes.

## Local camera tools

`npm run demo` starts the camera tools, normally at `http://127.0.0.1:4176/`. They run without
Python or a research API. A clean checkout opens in **Preview only**.

| Task                                   | Guide                                                                             |
| -------------------------------------- | --------------------------------------------------------------------------------- |
| Add models and start recognizing signs | [Turn on local recognition](../../docs/how-to/enable-local-recognition.md)        |
| Compare models with guided prompts     | [Test recognition accuracy](../../docs/how-to/test-recognition-accuracy.md)       |
| Record and label signing               | [Record and annotate sessions](../../docs/how-to/record-and-annotate-sessions.md) |
| Rescore a saved attempt or session     | [Replay saved gestures and sessions](../../docs/how-to/replay-saved-gestures.md)  |
| Measure frame rate and delay           | [Benchmark the browser](../../docs/how-to/benchmark-the-browser.md)               |

Look up [routes](../../docs/reference/routes.md),
[recognition behavior](../../docs/reference/recognition.md) and
[report formats](../../docs/reference/recognition-reports.md).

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
npm run test:presentation
npm run test:sessions
```

See [Run the checks](../../docs/how-to/run-checks.md#demo-only) for what each one covers and for the
checks that need local models.
