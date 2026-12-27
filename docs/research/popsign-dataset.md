# Five-sign landmark report

[Issue #75](https://github.com/peterbucci/signlab-platform/issues/75) uses **3,904
recordings** from the game subset of [PopSign ASL v1.0](https://signdata.cc.gatech.edu/view/datasets/popsign_v1_0/).
Georgia Institute of Technology and Deaf Professional Arts Network provide the videos
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). SignLab derived
synchronized hand and pose landmarks, standardized one label's spacing and filtered
by automatic quality checks. All outputs and individual decisions stay private.

## Selection

Each source count below is the published sign total, the number found, the number
of distinct clip hashes, the number licensed for extraction and the number successfully
decoded. No extraction failures remain. We checked the label and split at the archive,
member and review levels. See the [archive reconciliation](../how-to/extract-landmarks.md#process-popsign-without-keeping-the-videos)
for the 91-clip difference between published and observed split counts.

| Sign | Sources | Gesture review | Tracking review | Selected | Train | Validation | Test |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Hello | 860 | 102 | 36 | 722 | 446 | 139 | 137 |
| No | 881 | 35 | 40 | 806 | 522 | 143 | 141 |
| Please | 883 | 39 | 14 | 830 | 533 | 146 | 151 |
| Thank you | 864 | 82 | 39 | 743 | 467 | 132 | 144 |
| Yes | 851 | 24 | 24 | 803 | 520 | 134 | 149 |
| **Total** | **4,339** | **282** | **153** | **3,904** | **2,488** | **694** | **722** |

The 435 held records remain available in the original cache and private review queue.
Of the tracking flags, 148 had fewer than ten reliable observations on a single track
and five lacked sufficient continuous landmarks. The separate gesture checks used
hand shape, location and motion, including temple approach and outward release for
Hello. These cues were developed on training data and fixed for all splits. Either
hand could meet the cues. No reviewer independently verified the variants. A pass
can still contain an unintended sign and a flag can still be a valid example.

All 3,904 selected pairs reopened with matching timelines and at least ten complete,
unambiguous observations on one track. They contain 181,727 observations on the
longest reliable tracks. All clips have some pose data. The primary track can differ
from the one that triggered a gesture cue. No recording or content hash repeats.
All 47 signer IDs stayed within one provider split each (31 train, 8 validation,
8 test). Hello covers 46 signers and the other signs cover 47 each. Session IDs
and full parent-session recording links are unknown. The member ID identifies a clip.

The local purpose `extraction-only` records the scope of this run. The publisher
explicitly supports isolated sign recognition. Keep the provider partitions intact.
The label-dependent selection changes the test population. Never use those test clips
for tuning or treat this subset as an independent, sealed evaluation. No model was
trained or scored here.

## Repeat the selection offline

Use the private root from the [archive run](../how-to/extract-landmarks.md#process-popsign-without-keeping-the-videos)
and its matching review. The review is an input, separate from extraction. Under
`qc/`, supply `popsign-qc-run.json` (version string `1`, collection version, counts
per archive label and status, SHA-256 checksums keyed by CSV filename),
`popsign-qc-all.csv` and `popsign-qc-flagged.csv`. Both CSVs have the header
`sign,split,status,reason,longest_track,recording_id,clip_version`. The second must
be the ordered subset of all `gesture` and `tracking` rows. Keep `pass` rows in
the first CSV only. Never put these inputs in Git.

From the repository root with the original private directory in `$root`, run

```powershell
$env:PYTHONPATH = "$(Resolve-Path packages/storage/src);$(Resolve-Path services/worker/src)"
uv run --project services/worker --locked --extra extraction python tools/popsign_landmarks.py --root $root --select-passed 3904
```

The command checks the source, task settings, stream bytes, timeline and review
for every member, including held clips. It prints aggregate JSON. The immutable
selection index references only passes by split, plus the parent collection version
and review digests. It adds 530,765 payload bytes without copying streams. Publishing
`selected.receipt` is atomic. Repeating an identical selection is safe. A conflicting
selection cannot replace it. Verification and publication took 132 seconds locally,
with zero downloads, decodes or detector calls.

To read the selected training partition, pass the private root as a Python `Path`
and use this example. Each consumer must explicitly choose one split.

```python
from signlab_storage import LocalStore
from signlab_worker.extraction.popsign_selection import open_selected
from signlab_worker.extraction.views import primary_hand, synchronized

store = LocalStore(root / "store")
version = (root / "selected.receipt").read_text("ascii")
for source, streams in open_selected(store, version, split="train"):
    hand = primary_hand(streams["hands"])
    full = synchronized(streams["hands"], streams["pose"])
    assert hand.shape[0] >= 10 and hand.shape[1:] == (21, 3)
    assert full.xyz.shape[1:] == (75, 3)
```

## Selected frame coverage

All 387,910 frames reached both tasks. Positive source deltas ranged from 8,333
to 34,091 microseconds, with no timestamp resets or gaps over 100 ms. Counts include
lead-in and trailing frames. Slots follow tracked identities. Left and right are raw
handedness predictions, which may repeat or swap. Uncertain counts frames with any
ambiguous identity. Hand counts require all 21 points valid.

| Sign | Frames | Slot 0 | Slot 1 | Left | Right | Any | Both | Uncertain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Hello | 71,109 | 30,561 | 2,154 | 9,978 | 22,417 | 32,229 | 486 | 376 |
| No | 77,681 | 36,051 | 2,387 | 11,459 | 26,696 | 37,918 | 520 | 284 |
| Please | 86,275 | 49,122 | 2,036 | 15,406 | 35,548 | 50,429 | 729 | 192 |
| Thank you | 73,689 | 33,745 | 1,353 | 10,635 | 24,209 | 34,630 | 468 | 173 |
| Yes | 79,156 | 38,522 | 3,001 | 12,115 | 29,180 | 41,083 | 440 | 289 |
| Total | 387,910 | 188,001 | 10,931 | 59,593 | 138,050 | 196,289 | 2,643 | 1,314 |

Only 856 clips have at least one frame with two hands detected together. For the
other 3,048, the reason is unknown. A missing hand could be absent, outside the
frame, occluded or missed. Framing and occlusion were not manually reviewed.
Never fill a missing stream or coordinate using the visible hand.

Pose counts use the same frame totals. The nose is the head anchor. Mouth and
joint pairs require both points in the image with validity set and each available
presence and visibility score at least 0.5. Pose scores were available throughout
detected frames. An overall pose detection does not guarantee usable lower-body
landmarks. Both elbows qualify in 3.1% of frames and both hips in 0.3%.

| Sign | Pose | Nose | Mouth | Shoulders | Elbows | Wrists | Hips |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Hello | 71,020 | 71,020 | 71,020 | 70,237 | 1,821 | 1,661 | 208 |
| No | 77,616 | 77,612 | 77,611 | 76,805 | 2,668 | 2,595 | 199 |
| Please | 86,213 | 86,213 | 86,213 | 85,901 | 2,592 | 3,476 | 337 |
| Thank you | 73,618 | 73,618 | 73,618 | 72,876 | 2,293 | 2,113 | 244 |
| Yes | 79,095 | 79,095 | 79,094 | 78,532 | 2,557 | 2,414 | 149 |
| Total | 387,562 | 387,558 | 387,556 | 384,351 | 11,931 | 12,259 | 1,137 |

## Processing budget and coverage before selection

The first five validation archives covered all signs and their results were retained.
They exposed incomplete hand coverage (736 of 769 met the minimum). We reconstructed
the projections below after extraction by multiplying each validation measurement
by the ratio of all clips to validation clips for that sign. These are retrospective
estimates. The synthetic feasibility test preceded collection. No prospective
PopSign forecast or manual framing sign-off was recorded.

Each cell gives **logged seconds / decimal MB stored / clips with at least ten
reliable primary-hand observations**. Estimates and totals use unrounded inputs.
Observed windows run from the first logged native task to the archive receipt,
summed across archives. They exclude early cache warmup, preflight, transfers
and pauses between jobs. They measure elapsed time with concurrency.

| Sign | Validation sample | Estimated full | Observed full |
| --- | ---: | ---: | ---: |
| Hello | 323 / 83.5 / 152 | 1,768 / 457.6 / 833 | 1,553 / 521.5 / 824 |
| No | 396 / 94.2 / 144 | 2,224 / 528.5 / 808 | 2,145 / 526.6 / 841 |
| Please | 398 / 94.8 / 155 | 2,213 / 526.3 / 861 | 2,098 / 596.9 / 873 |
| Thank you | 434 / 93.6 / 146 | 2,469 / 531.8 / 830 | 1,700 / 529.5 / 825 |
| Yes | 298 / 80.3 / 139 | 1,764 / 474.5 / 821 | 1,731 / 537.1 / 828 |
| Total | 1,850 / 446.3 / 736 | 10,437 / 2,518.6 / 4,153 | 9,226 / 2,711.7 / 4,191 |

The full 15-archive run covered 428,616 frames in about 3½ hours including pauses.
The initial store used 2,711,681,373 bytes with metadata. The selected hand and
pose payloads account for 601,635,407 and 1,843,672,472 bytes respectively.
The runner removed its verified downloads. No raw video is needed for reuse.

## Historical inventory

The historical collection was superseded for this run. All 310 expected MP4s were
found. The 247 merged public-source entries and 63 later entries require independent
provenance review. Nine rows share two hashes across conflicting labels. Distinct
within-sign counts overlap across signs. Global distinct counts use SHA-256.

| Sign | Expected | Found | Distinct within sign | Conflicting rows | Selected |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hello | 60 | 60 | 60 | 1 | 0 |
| No | 71 | 71 | 70 | 2 | 0 |
| Please | 58 | 58 | 58 | 1 | 0 |
| Thank you | 53 | 53 | 53 | 2 | 0 |
| Yes | 68 | 68 | 66 | 3 | 0 |
| Total | 310 | 310 | 303 global | 9 | 0 |

Decodability and authorization remain unverified for every historical sign.
No historical recording was decoded, relabeled, deleted or included in this pass.
