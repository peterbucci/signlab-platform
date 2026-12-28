# SignLab browser demo

The public site and the local camera tools. Use Node.js 24.20.0 and npm 11.19.0.

```sh
cd apps/demo
npm ci
```

## Visitor site

Run `npm run dev` and open the printed URL. For a guided tour, follow
[Take a first look](../../docs/tutorials/first-look.md).

`npm run build` creates and checks the site in `dist/`. Only that folder belongs on a public host.
Keep the development server, local tools and private files off it. To preview the build offline, run
`node node_modules/vite/bin/vite.js preview --host 127.0.0.1`.

Before adding any video or image, review its permissions, the release allowlist and the content
security policy. The charts use the reviewed
[public study export](../../docs/reference/public-study-export.md).

For a release rehearsal, use the
[static release guide](../../docs/how-to/rehearse-the-static-release.md). With Playwright Chromium
installed and OpenSSL on PATH, run `npm run release:check -- --output=../../../review-90` from this
directory in a disposable checkout. Choose a fresh output folder outside the repository. Run
`npm run release:verify -- ../../../review-90/site` before handoff. Neither command publishes.

## Local camera tools

Run `npm run demo`, normally at `http://127.0.0.1:4176/`. Without private models it opens in
**Preview only**.

- [Turn on local recognition](../../docs/how-to/enable-local-recognition.md)
- [Test recognition accuracy](../../docs/how-to/test-recognition-accuracy.md)
- [Record and annotate sessions](../../docs/how-to/record-and-annotate-sessions.md)
- [Replay saved gestures and sessions](../../docs/how-to/replay-saved-gestures.md)
- [Measure browser performance](../../docs/how-to/benchmark-the-browser.md)

## Verify

Follow the [demo checks](../../docs/how-to/run-checks.md#demo-only). They include the ones that need
local models.
