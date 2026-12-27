# Stabilization and recovery record · 2026-12-22

[Story #108](https://github.com/peterbucci/signlab-platform/issues/108) establishes
[one development baseline](#check-out-this-baseline). Use main at
`90457967da7f5c5c6401055a1442b69a3aa4b18e` until the owner approves subsequent merges.
No application code, release settings, training inputs or experiment results changed.

**Decision.** The baseline supports design review in #109. Keep #108 open for review of
the preservation evidence. Keep all originals and recovery copies. No retirement is safe
on the strength of a same-disk copy. Independent private recovery belongs with #11.
Treat #8–#11 as separate evidence gates. Do not start integration or remove routes in #109.

## Checkout and branch decisions

The audit covered eight accessible project repositories, each with one registered worktree.
The baseline clone has 17 local branches including main. All 17 matched their live GitHub
heads. Its 38 cached origin branches also matched. The live inventory had 39 branches
before this documentation branch, including the remote-only roadmap branch. Direct Git
network access was unavailable. GitHub supplied the branch list and each head SHA.

| Work | Evidence and action |
| --- | --- |
| Primary platform | Clean on main after verification. The original feature branch remains two commits ahead and zero behind at `21970d8`. Retain through #107 review. |
| Separate visual redesign | Local-only `feat/lab-visual-rework` at `afd3437`, one commit above main. Clean. Preserve its 37-file change privately. Review sidebar, palette, archive guidance and tests in #109 before publishing anything. |
| Saved #76 draft | One stash at `a514863`, including the third parent with five untracked files. Eight of 13 changed paths match main exactly. Preserve the alternate aggregate, component, tests, CSS and Studio README. The draft uses a different coverage schema. Do not pop it over the current reports. |
| Private-session snapshot | Local HEAD `430f9fa`, 25 staged paths. Its staged tree `69fd3601` equals `396fe2c` and merged #81. Preserve index patch and snapshot. Eligible for later archival. |
| Storage snapshot | Local HEAD `21ab056` is clean. Tree `b98f7f34` equals `36d61e8` and merged #69. Archive after approval. |
| Boundary snapshot | Local HEAD `6deaccd`, 20 staged paths. Staged tree `96082796` equals `0aa1466` and merged #80. Preserve index patch and snapshot. Eligible for later archival. |
| Earlier SignLab | Clean at `c923c4a`. Of 53 local branches, 52 matched live heads. Preserve the unpushed planning history at `5be9cc6` including `3e7ddfe`. Six newer and two stale dependency bot refs explain the difference between 60 live and 56 cached heads. Keep separate from platform history. |
| Desktop and January prototype | Local-only repositories at the two [migration pins](migration.md). Preserve both histories, untracked source archive, ignored research and private configuration. Do not publish the histories. The desktop history includes a weight file. The prototype's migrations belong only to that prototype. |

Of the original 39 platform heads, 35 topic branches were ancestors of main. To enumerate
retirement candidates after an approved refresh, run `git branch --merged origin/main` and
`git branch -r --merged origin/main`. Exclude main, symbolic refs and active branches.
Recheck exact SHAs, open PRs, worktree status and ignored files before any action.
The three commits on `feat/recognition-model-comparison` are outside main's ancestry,
but its tip `8270f64` has the same full tree `2cde8dd7` as `2722615` (#54).
Retain its history and do not replay those commits. The two remaining topic heads are #107 and #115.

## Review order and overlap

1. **Review #107 first** at `21970d83a5703c3a101b77fc9a3d22b373829bdf`.
   [Actions](https://github.com/peterbucci/signlab-platform/actions/runs/50198493884)
   passed both jobs. The head was mergeable into the pinned main with no review threads.
   A local recheck passed 26 root tests, 45 tests selected by `-k cross`, 30 Studio
   tests, the Studio build and browser checks. These counts are separate from main.
2. **Reconcile #115** at `4aa007c` after #107 if both are approved. It was individually
   mergeable with no workflow run on its docs-only head. An isolated three-way simulation
   with its three reviewed files found a conflict in `docs/ROADMAP.md`. Retain the
   two-product sequence, link the frozen study and results in the research section and update
   the #107 status. Recheck links, tests and GitHub mergeability on the resulting revision.
3. **Bring both versions to #109.** The unpublished UI and #107 touch five common paths.
   A dry run conflicts in Studio's `src/app/App.tsx` and
   `src/features/comparison/results.css`. Also review both READMEs and
   `apps/studio/browser/results.mjs`. The redesign links to a fixed camera port and omits
   the grid route. Preserve deep links, accessible navigation, archive access, grid comparisons
   and all local camera workflows in the design review. Do not merge either side wholesale.

[Study evidence](https://github.com/peterbucci/signlab-platform/blob/21970d83a5703c3a101b77fc9a3d22b373829bdf/docs/CROSS_RESULTS.md)
covers nine combinations and three seeds. The reporter revalidated the protocol, inputs,
receipts and 27 distinct checkpoints. Recomputing the report in memory reproduced the private
report and tracked Studio aggregate byte for byte (SHA-256
`7a6c4b7b80adf33c4af15a78f2f25bcc5405f22b0fbe91226cd98c1795d5e596`).
No refits or new qualification took place. Mamba with image and shoulder paths tied at 97.79%
on 693 shared development clips. Image retained the additional validation clip and used fewer
streams. Its lead over CNN + Transformer image was two predictions in 2,079 and can reverse
when omitting one signer. Compare Mamba image (11.64 ms warmed median CPU) with Dense hand
(95.91%, 5.62 ms) in #77. These times exclude tracking. Keep browser defaults unchanged.

## Research and recovery

The private inventory recorded sizes and SHA-256 digests for 62,805 files across 16 roots.
A recorded hash establishes a baseline. Only comparisons against existing trusted evidence
or verified replicas establish prior identity. No serialized legacy model was loaded for discovery.

- **Historical evidence.** The pinned export regenerated the same decoded archive payload
  (`cfb85144313f3578e36bc7aa216d22ab22d3f7a61dfb317ecb8a85538008dadb`).
  All 464 stable source IDs were unique, with 457 successes, six failures and one historical
  running record. All four selected configurations and metrics matched the projection,
  including TCN 54/62. Five local SQLite files passed read-only quick checks. All 535
  quarantine objects matched size and digest, including four promoted models. Of 532 attempt
  records, 525 had a unique matching segment basename and seven had no reference. Leave
  relocation and unambiguous identity checks to #10. Retain four unreferenced segments.
- **Research inputs.** Preserve source archives, permissions, recordings, label maps, plans,
  split receipts, streams and outputs together. All 17 top-level receipts resolved. All 13,034
  PopSign version, manifest and payload checks passed, including 4,339 clip and 8,678 stream
  records. Both feature batches and 3,182 manifest input digests matched. This was an
  integrity audit only. No provider test scoring was performed.
- **Runs.** Preserve the full #66 continuation (18 verified runs), two earlier attempts and
  the unique interrupted checkpoint with no run record. Never promote the latter. Preserve
  #76 (9), #99 (21) and #100 (27) checkpoints, protocols, predictions, measurements and
  reports. All 57 matched saved hashes. Preserve original browser exports, experimental
  candidate, source scripts, user reviews and historical runs. Keep the older grid snapshot
  separate because its protocol and results differ from #107.
- **Development snapshots.** Keep bridge scripts, alternate reports, review screenshots,
  source archives, scratch indexes and synthetic fixtures until reviewed. Build outputs,
  installed dependencies, type-checker caches and ordinary test caches can be regenerated
  from pinned inputs. Preserve the last usable offline package cache until a replacement
  install succeeds. Never classify a location by its temporary name alone.

Six private Git bundles were verified and restored into separate local repositories. Full
object checks passed. Reapplying the two cached binary patches reproduced both expected
index trees. Recovery includes the redesign and stash parents. Desktop and prototype source
snapshots and selected draft copies were checked against their originals. They do not back up
private databases, model bytes, working configurations or complete historical source repositories.

To recover, use a new private directory. Run `git init`, then `git bundle verify <bundle>`,
`git bundle unbundle <bundle>` and `git fsck --full <saved-head>`. Use `git branch recovered <saved-head>` to retain the recovered history. For staged work, load the snapshot HEAD with `git read-tree <saved-head>`,
apply `git apply --cached <patch>` and compare `git write-tree` with the recorded tree.
For the draft, inspect all three parents and apply only in a disposable checkout of its first
parent. Never restore over active work. Before retirement, use an approved independent private
destination, consistent database snapshots, a second-root restore and digest comparisons.
Keep private inventories, backup locations, credentials and raw evidence outside GitHub.

## Baseline verification

| Check | Result at the pinned main |
| --- | --- |
| Install | Clean source export, locked npm and uv installs using cached packages, Chromium 151.0.7922.34. npm warned about the protobufjs postinstall policy. No policy change required. |
| Root | 26 tests passed, archive reproduced, whitespace checks clean. |
| Demo | 495 tests and 41 staging checks passed. Format, lint, type checks, replay, release and private-feature checks passed. |
| Studio | 27 tests, formatting, lint, type checks, production build, browser navigation and accessibility passed. |
| Runtime | Three loopback HTTP 200 responses. Synthetic camera, preview-only mode, three verified exports, guided scoring, rollback, responsive layouts, recording and annotation passed. Browser network guards reported zero prohibited requests in demo checks. |
| Worker | Ruff, formatting and strict mypy passed. 553 passed with native extraction and Python-level capture. 58 Keras deprecation warnings. Default capture previously exited with Windows error `0xc0000008`. |
| Storage | Ruff, formatting and mypy passed. 34 passed, one skipped because the sandbox denied Windows junction creation. Repeat the parent-link test on a capable host. |
| Outside scope | Fresh network download, physical webcam and device qualification, independent disaster recovery and hosted services remain unverified. No platform database migrations exist to apply. |

## Check out this baseline

Moved here from the former development guide on 2026-12-27.

Verified 2026-12-22 on Windows x64 at [main after #106](https://github.com/peterbucci/signlab-platform/commit/90457967da7f5c5c6401055a1442b69a3aa4b18e). The revision remains a historical reproduction target.

```powershell
git clone https://github.com/peterbucci/signlab-platform.git
Set-Location signlab-platform
git switch --detach 90457967da7f5c5c6401055a1442b69a3aa4b18e
git status --short --branch
git rev-parse 'HEAD^{tree}'
```

Expect tree `90d6cdc3cbbdb9ab32ae7daf63096725ca09523a`. The detached revision is for reproduction.
