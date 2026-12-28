# Static release rehearsal · #90

**Website — GO for owner review under #113.** No publication has been authorized.
**Live recognition — HOLD.** These decisions are independent. Neither command below deploys.
Keep the six approved pages, illustrated Hello and [reviewed aggregate](../research/public-study-export.md).
No dependency on completing the Studio pipeline, a deeper #88 tour or model qualification.

**Current site differs · 2026-12-27.** [#160](https://github.com/peterbucci/signlab-platform/pull/160)
changed documentation links in the visitor site, so its script and page no longer match the inventory
below. The release check stops at that mismatch until a changed inventory is reviewed.

## Candidate and evidence

The website comes from [#89 at 688586a](https://github.com/peterbucci/signlab-platform/commit/688586a2a15f31df9ee9faef16d257922f00e633).
[Inventory v1](../../apps/demo/release-inventory.json) is the exact path, byte and SHA-256 allowlist.
Its own SHA-256 is `24586eea1fd40d1776bf025e3e5e2d4dffebd30cbe88b456b84fbc034822c10e`.
Record the full source commit and inventory digest together. The original HTML, JS and CSS total
283,319 bytes. The handoff adds only 9,050 bytes of license notices and 417 bytes of host policy.
The host consumes `_headers`. The app never requests it or the notices.

Use a clean checkout, Node 24.20.0, npm 11.19.0 and OpenSSL 3 with `openssl` on PATH.
On Windows use the native Git for Windows mingw64/bin executable. From the repo root run

```sh
git rev-parse HEAD
git status --short
python -B tools/export_public_study.py
cd apps/demo
npm ci
npx playwright install chromium
npm run format:check
npm run lint
npm test
npm run test:staging
npm run test:browser
npm run test:presentation
npm run release:check -- --output=../../../review-90
npm run release:verify -- ../../../review-90/site
```

The Python check is a maintainer provenance check, independent of the Node build. Choose a fresh
output directory outside the checkout. Discard incomplete runs. Require a successful exit and
`evidence/preview.json`. Reverify the exact `site` directory just before upload. No private
services, installed recognition assets, account, camera or DNS setup are needed. The host binds
only to loopback, creates a one-day certificate, deletes its temporary key and scopes Chromium
trust to that test key. The separate optional camera test uses a second loopback origin.

On a planned update, review the source diff, dependencies, notices, bundled data, URLs and
generated output first. From apps/demo after a fresh build, inspect the proposed inventory with

```sh
node --input-type=module -e "import {candidate,inventory} from './scripts/sitePackage.mjs'; console.log(JSON.stringify(inventory(await candidate()),null,2))"
```

Review every changed byte count, path and digest before replacing the inventory in a separate
review. Record the new inventory digest here. Never fix a mismatch by automatically accepting
current output. A byte change invalidates earlier publication approval.

### Rehearsal results · 2026-12-22

Chromium 151 on Windows, with the private Compose engine unavailable and Studio, API, PostgreSQL
and worker stopped. The CI job repeats the rehearsal without a private stack. Its
`signlab-static-review` artifact contains only the report and twelve public screenshots.
Keep those out of the upload. Preserve evidence with the release record before CI retention ends.

| Check | Observed |
| --- | --- |
| Six cold entries and reloads at 390 and 1440 CSS pixels | Each loaded the intended page from a fresh context with only HTML, JS and CSS |
| Access and layout | Visible keyboard skip, axe WCAG A/AA checks, no page overflow, no prohibited requests or camera requirement |
| Additional presentation suite | 320, landscape 568, 768, 1280 and 200% equivalent reflow, keyboard, touch and reduced motion |
| Isolation | No tracker, media, weights, dataset, private identifiers, API client, raw predictions, archive, diagnostic or recording UI in the package |
| Offline after load | Storyboard, full cohort, navigation and illustrated playback work. A cold web visit and repository links need connectivity |
| Release recovery | Verified content types, byte hashes, 304 responses, browser asset reuse, rejected unknown paths and a temporary A → B → A switch with fresh HTML and restored hashes |
| Optional failures | Synthetic denial and missing camera API, explicit return to the illustration, bad hashes, untrusted cache, interrupted replacement, offline rollback |

The browser widths are emulated. No physical phone, screen reader, production CDN, public
certificate, real camera, accuracy or network field performance is certified here.

## Host and release procedure for #113

Use a dedicated [Netlify default HTTPS origin](https://docs.netlify.com/manage/domains/domains-fundamentals/understand-domains/)
and [manual folder deploys](https://docs.netlify.com/deploy/create-deploys/). This supports
[custom headers](https://docs.netlify.com/manage/routing/headers/) and
[atomic rollback](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/)
without connecting source control. A [GitHub Pages project site](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)
normally adds a repository path. That would require rebuilding and retesting today's absolute
asset URLs or arranging a different origin. No hosting account or target URL was provisioned.

1. Obtain explicit approval for the provider, intended HTTPS name, exact source and inventory,
   storyboard or new media, initial upload and recovery plan. Confirm project ownership, current
   plan and access. Even a provider preview upload can publish files. Never upload for testing
   without that approval. No DNS changes are needed.
2. After authorization only, use a manual project with no Git integration, auto publishing, build
   command, server functions, form capture, analytics, snippet injection or asset rewriting.
   Upload **only the verified site folder**. Never upload its parent, dist, a checkout, evidence
   or any local-launcher output. Record the actual URL, deploy ID, UTC time and previous good ID.
3. Serve from the origin root. Check `/#/`, `/#/studio`, `/#/demo`, `/#/engineering`,
   `/#/research` and `/#/about` directly and after refresh. Fragments stay in the browser.
   No wildcard SPA rewrite, proxy, base path or service worker. Unknown fragment routes return
   to Overview. Raw private paths and missing assets must fail with 404.
4. Verify HTTPS redirect, valid certificate, MIME types, no transforms and the decoded body hashes
   from a clean browser. Confirm CSP blocks connections, frames and workers, camera and microphone
   permissions are disabled, and there are no extra script, analytics, API or model requests.
   Check the [default browser revalidation](https://docs.netlify.com/build/caching/caching-overview/)
   for HTML and notices. Only fingerprinted assets get a year of immutable caching. Never replace
   a cached asset at the same URL. Reload a previously open tab and check mobile and desktop again.
   A deployment during a cold load can strand a request for an old hash. Retry with fresh HTML.
5. Check the repository links signed out, plus focus, touch controls, the transcript, video label
   and cohort caveats. Record results before adding a portfolio or README link. Stop and recover
   on any unexplained differences.

### Restore or withdraw

Freeze uploads. In the project's Deploys list choose the previously recorded successful deploy,
check its inventory and select **Publish Deploy**. If expired, use the retained verified folder
under the approved recovery plan. Retest the six links, headers, content hashes and cold/warm
loads. Record recovered deploy ID and time. For a first release with no fallback, an exposure
or an unsafe prior snapshot, [disable the project](https://docs.netlify.com/manage/projects/disable-project/)
and investigate. Rollback cannot retract downloaded bytes or guarantee removal of old permalinks.
Restrict obsolete URLs and coordinate purge/removal with the host before restoring access.

## Publication assets

Review the screenshots in `evidence` at both widths. Suggested portfolio choices are
`overview-1440.png` for the platform, `demo-390.png` for the illustrated Hello exercise and
`research-1440.png` for development results. Keep captions and surrounding scope visible.
The Studio screenshot depicts a **proposed workflow**, including the camera chapter.
Implemented features include feature-plan editing, reviewed results, local tools and private
catalog storage. Integrated end-to-end job submission and camera testing in Studio are planned.

Keep the storyboard and “Video planned” label for the first release. No video or private Studio
capture is included. For a later recording, capture only approved implemented views with synthetic
inputs. Show feature-plan editing and the results view, label precomputed validation explicitly,
and finish on the camera-free drawing. Exclude faces, voices without consent, accounts, paths,
recordings, tokens and raw data. Review every frame, audio, metadata, transcript, captions,
poster, rights and exact hashes with the owner. Revisit CSP, budgets, allowlist, fallbacks and
all checks before any media change.

## Optional live release and #35 / #36 decision record

The synthetic cache tests exercise the existing bundle verifier with inert bytes. The local
preview tests exercise the camera boundary separately. They do not implement a public switch or
qualify any export. Keep the static origin camera-blocked. A future variant needs an independent
opt-in entry and release record, a safe exit to `/#/demo` and no access to private tools.
Require #17 qualification, #33 approval and distribution rights, applicable #77 comparisons,
and matching model, tracker, feature plan, label order, detector, runtime and policy digests.
Include device/browser coverage, miss and false-trigger denominators, timing and quality limits.
A #67 export or #100 validation score is insufficient.

If withdrawn, stop new sessions and downloads, release tracks and workers, retire the optional
entry and invalidate revoked cache pins. Restore only an independently approved, still trusted
compatible manifest after verifying all components. Otherwise leave recognition off and link
directly to the illustration. Never roll the website back to re-enable a revoked bundle.
A website rollback must leave this separate decision untouched.

Copy one record per decision. Blank approval means hold.

| Required record | Website | Optional live |
| --- | --- | --- |
| Recommendation | GO for #113 review | HOLD |
| Source SHA, inventory or manifest digest, CI and dated evidence | pending owner record | missing exact bundle |
| Host, URL, privacy review and approved media or rights | pending | pending |
| Desktop, mobile, keyboard, access and network results | attach public preview | qualification outstanding |
| Scope and known limitations | five signs, development results, illustrated demo | live evidence outstanding |
| Prior deploy or trusted fallback, withdrawal owner and drill | record ID or first-release disable | off, return to illustration |
| Owner, explicit decision, timestamp and permitted actions | awaiting approval | awaiting separate approval |
| Released ID, verification and rollback outcome | no deployment | disabled |
