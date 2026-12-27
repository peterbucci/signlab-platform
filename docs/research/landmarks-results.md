# Does wrist movement help recognize the five PopSign gestures?

**Yes, especially for Please.** On 693 matched validation clips, adding the wrist path to the hand-only model raised mean accuracy from 95.91% to 97.07%. Both wrist paths got 24 more answers right across 2,079 predictions. Please accounted for 19 of those 24. In particular, the image path cut the number of times the model predicted Thank you for Please from 41 to 22 across three seeds.

[Study #76](https://github.com/peterbucci/signlab-platform/issues/76) keeps [Dense + Attention](classifiers-results.md) fixed. **A** uses the primary hand's positions and velocities relative to the wrist. **A-image** adds the wrist path in the image. **A-body** measures the wrist relative to the shoulder midpoint in units of shoulder width. Both additions include position, velocity and a validity flag. All three plans trained from scratch on exactly the same 2,475 clips.

## Decision for [#100](https://github.com/peterbucci/signlab-platform/issues/100)

Carry **A and A-body** forward under the [rule frozen before fitting](landmarks-protocol.md#decision-for-the-next-comparison). Both wrist plans gained at least one point on matched clips, won at least two seeds, improved full-cohort accuracy and stayed within the two-point recall limit on every sign. They tied on matched accuracy and width. A-body won the next tiebreaker on median CPU model time, 9.58 ms against 10.13 ms.

**This is a narrow tiebreaker.** A-image won all three seeds against A, needed no pose tracker, covered every validation clip and had a lower p95. A-body lost one Yes clip to missing shoulder data. The timing excludes tracking and comes from a shared machine. It cannot establish which plan would be faster on camera. Keep the original live recognizer unchanged.

## Validation accuracy

The matched set contains 693 clips supported by every fitted plan. The full set includes all 694 clips, counting missing inputs as misses. Each seed uses the same split. Accuracy is the mean ± sample standard deviation across seeds 42, 43 and 44.

| Plan | Matched (%) | Full (%) | Full correct per seed | Missing clips |
| --- | ---: | ---: | ---: | ---: |
| A | 95.91 ± 1.48 | 95.92 ± 1.48 | 657 / 663 / 677 | 0 |
| A-image | 97.07 ± 0.55 | 97.07 ± 0.55 | 671 / 672 / 678 | 0 |
| A-body | 97.07 ± 0.08 | 96.93 ± 0.08 | 673 / 673 / 672 | 1 |

## Paired changes

Each row compares the candidate with its reference on the same clips and seeds. Changes are mean ± sample standard deviation in percentage points, computed before rounding. A gain fixes a reference error. A loss turns a correct reference answer into an error. Counts pool all three seeds. Wins count seeds with higher matched accuracy.

| Candidate | Reference | Matched change | Full change | Wins | Matched gains / losses | Full gains / losses |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| A-image | A | +1.15 ± 0.95 | +1.15 ± 0.94 | 3 | 41 / 17 | 41 / 17 |
| A-body | A | +1.15 ± 1.56 | +1.01 ± 1.56 | 2 | 42 / 18 | 42 / 21 |
| A-body | A-image | 0.00 ± 0.63 | -0.14 ± 0.63 | 2 | 11 / 11 | 11 / 14 |

## Recall by sign

Each cell lists matched / full recall in percent. The headers give the corresponding numbers of distinct clips.

| Plan | Hello (139 / 139) | No (143 / 143) | Please (146 / 146) | Thank you (132 / 132) | Yes (133 / 134) |
| --- | ---: | ---: | ---: | ---: | ---: |
| A | 96.88 / 96.88 | 98.37 / 98.37 | 89.04 / 89.04 | 98.23 / 98.23 | 97.49 / 97.51 |
| A-image | 97.12 / 97.12 | 98.14 / 98.14 | 93.38 / 93.38 | 99.24 / 99.24 | 97.74 / 97.76 |
| A-body | 97.36 / 97.36 | 98.14 / 98.14 | 93.38 / 93.38 | 99.24 / 99.24 | 97.49 / 96.77 |

- **Please** improved equally with both paths. That supports including wrist movement. It leaves open whether a circular path relative to the chest was the useful part.
- **Hello** and **Thank you** improved slightly. Neither fitted path used head or mouth offsets. Image XY alone cannot resolve motion toward the camera.
- **Yes** showed little change on matched clips. Forearm orientation lacked coverage, and the XY angle cannot establish three-dimensional rotation.
- **No** lost one correct prediction out of 429 with each path. Finger articulation was available to all plans, so we cannot isolate its contribution here.

<details>
<summary>Recall changes for each comparison</summary>

Values are percentage points relative to the named reference. Each cell lists matched / full changes.

| Candidate | Reference | Hello | No | Please | Thank you | Yes |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| A-image | A | +0.24 / +0.24 | -0.23 / -0.23 | +4.34 / +4.34 | +1.01 / +1.01 | +0.25 / +0.25 |
| A-body | A | +0.48 / +0.48 | -0.23 / -0.23 | +4.34 / +4.34 | +1.01 / +1.01 | 0.00 / -0.75 |
| A-body | A-image | +0.24 / +0.24 | 0.00 / 0.00 | 0.00 / 0.00 | 0.00 / 0.00 | -0.25 / -1.00 |

</details>

<details>
<summary>Confusion matrices and missing predictions</summary>

Rows give the true sign and columns the predicted sign. Each clip contributes one outcome per seed. A miss means the plan lacked usable inputs. Each cell lists matched / full counts.

| Plan | True sign | Hello | No | Please | Thank you | Yes | Misses |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | Hello | 404 / 404 | 0 / 0 | 1 / 1 | 7 / 7 | 5 / 5 | 0 / 0 |
| A | No | 1 / 1 | 422 / 422 | 2 / 2 | 0 / 0 | 4 / 4 | 0 / 0 |
| A | Please | 1 / 1 | 0 / 0 | 390 / 390 | 41 / 41 | 6 / 6 | 0 / 0 |
| A | Thank you | 2 / 2 | 1 / 1 | 4 / 4 | 389 / 389 | 0 / 0 | 0 / 0 |
| A | Yes | 4 / 4 | 6 / 6 | 0 / 0 | 0 / 0 | 389 / 392 | 0 / 0 |
| A-image | Hello | 405 / 405 | 1 / 1 | 2 / 2 | 3 / 3 | 6 / 6 | 0 / 0 |
| A-image | No | 0 / 0 | 421 / 421 | 1 / 1 | 0 / 0 | 7 / 7 | 0 / 0 |
| A-image | Please | 1 / 1 | 1 / 1 | 409 / 409 | 22 / 22 | 5 / 5 | 0 / 0 |
| A-image | Thank you | 0 / 0 | 0 / 0 | 2 / 2 | 393 / 393 | 1 / 1 | 0 / 0 |
| A-image | Yes | 6 / 6 | 3 / 3 | 0 / 0 | 0 / 0 | 390 / 393 | 0 / 0 |
| A-body | Hello | 406 / 406 | 2 / 2 | 2 / 2 | 4 / 4 | 3 / 3 | 0 / 0 |
| A-body | No | 1 / 1 | 421 / 421 | 1 / 1 | 0 / 0 | 6 / 6 | 0 / 0 |
| A-body | Please | 0 / 0 | 2 / 2 | 409 / 409 | 23 / 23 | 4 / 4 | 0 / 0 |
| A-body | Thank you | 1 / 1 | 0 / 0 | 2 / 2 | 393 / 393 | 0 / 0 | 0 / 0 |
| A-body | Yes | 3 / 3 | 5 / 5 | 2 / 2 | 0 / 0 | 389 / 389 | 0 / 3 |

</details>

## Training and inference

Width counts input channels per frame. Fit time sums all three seeds, including validation and checkpoint writes. Size is the largest saved Keras checkpoint, including optimizer state. Latency pools warmed CPU calls on individual eligible clips across seeds. It excludes landmark tracking and preprocessing. These measurements used Windows x64, an Intel Core i9-14900HX, Python 3.12.14, Keras 3.13.2 and TensorFlow 2.21.0.

| Plan | Width | Parameters | Fit (s) | Size (KiB) | Calls | Median (ms) | p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 126 | 34,054 | 120.6 | 454.1 | 2,082 | 10.96 | 16.38 |
| A-image | 131 | 34,694 | 107.7 | 461.3 | 2,082 | 10.13 | 15.20 |
| A-body | 131 | 34,694 | 123.7 | 461.3 | 2,079 | 9.58 | 33.02 |

<details>
<summary>Accuracy and training costs by seed</summary>

The selected epoch is the first with the highest matched validation accuracy.

| Plan | Seed | Matched (%) | Full (%) | Selected / total epochs | Fit (s) | Size (KiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 42 | 94.66 | 94.67 | 13 / 21 | 37.8 | 454.1 |
| A | 43 | 95.53 | 95.53 | 9 / 17 | 29.9 | 454.1 |
| A | 44 | 97.55 | 97.55 | 27 / 30 | 53.0 | 454.1 |
| A-image | 42 | 96.68 | 96.69 | 16 / 24 | 41.6 | 461.3 |
| A-image | 43 | 96.83 | 96.83 | 7 / 15 | 26.2 | 461.3 |
| A-image | 44 | 97.69 | 97.69 | 17 / 25 | 39.9 | 461.3 |
| A-body | 42 | 97.11 | 96.97 | 27 / 30 | 44.9 | 461.3 |
| A-body | 43 | 97.11 | 96.97 | 21 / 29 | 45.4 | 461.3 |
| A-body | 44 | 96.97 | 96.83 | 13 / 21 | 33.4 | 461.3 |

</details>

## Which inputs were available?

We applied the [coverage rule](landmarks-protocol.md#coverage-and-missing-observations) before training. Each clip needed at least 10 complete time points out of 30. Each plan needed at least 80% usable clips for **each** sign in both splits. All counts below are distinct usable clips. The sign columns refer to validation.

| Plan | Train | Validation | Hello | No | Please | Thank you | Yes | Decision |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| A | 2,488 | 694 | 139 | 143 | 146 | 132 | 134 | Fit |
| A-image | 2,488 | 694 | 139 | 143 | 146 | 132 | 134 | Fit |
| A-body | 2,475 | 693 | 139 | 143 | 146 | 132 | 133 | Fit |
| A-arms | 55 | 3 | 0 | 1 | 2 | 0 | 0 | Insufficient arm coverage |
| B | 6 | 0 | 0 | 0 | 0 | 0 | 0 | Insufficient second track |
| C | 0 | 0 | 0 | 0 | 0 | 0 | 0 | Needs both tracks and arms |
| D | 0 | 0 | 0 | 0 | 0 | 0 | 0 | Needs C before head offsets |
| A-forearm | 51 | 3 | 0 | 1 | 2 | 0 | 0 | Needs arms and a side assignment |
| C-distance | 0 | 0 | 0 | 0 | 0 | 0 | 0 | Needs C before inter-hand distance |
| C-torso | 0 | 0 | 0 | 0 | 0 | 0 | 0 | Needs C before hip and shoulder motion |

A second hand appearing briefly does not give a stable second track. B requires at least ten consecutive source observations and enough aligned measurements of both hands. The seven plans below the threshold have **no accuracy estimate**. In particular, D tells us nothing about the value of head offsets in a simpler one-hand model.

The three fitted plans used the same matched clips. A-image had 69,749 complete path samples out of 74,250 training points and 19,309 out of 20,790 validation points. Requiring shoulders removed 313 additional points in 91 training clips and 12 points in six validation clips. Both paths include a validity flag. The A-body versus A-image comparison therefore changes the reference frame and some usable time points together.

The original review did not record dominant hand. A stable track was chosen without looking at the sign. Of 3,182 development clips, 372 had at least one ambiguous hand detection. For the forearm control, the wrist vote associated 703 clips with the left arm and 1,640 with the right. The remaining 839 were unresolved. The vote cannot identify signing dominance.

## Limits and next evidence

The [PopSign review and attribution](popsign-dataset.md) describe the source videos, automatic filtering and variant uncertainty. The original development split has 31 training signers and eight different validation signers. Session boundaries are unknown. The automatic checks already used shape, location and motion, so these results apply to that selected population. The same validation set guided checkpoint selection and comparison. Seeds repeat those clips. The 722 provider test clips stayed sealed. There was no guided replay, live detector change or browser qualification.

This five-sign vocabulary has no controlled pair that differs only in use of a second hand. To evaluate those inputs, collect examples that require two hands, include one-hand controls and record the active side. Use independent sessions across signers with both hands, elbows and hips in frame. Check stable tracks and sign-level coverage before training. A separate one-hand plus head-offset control could test the proposed head and mouth cues without requiring two usable hands.

## Reproduction identifiers

The [worker and rules before the first fit](https://github.com/peterbucci/signlab-platform/commit/245453bef52989b6f7b4d299528ad38c1a1050f4) implement the [protocol and replay commands](landmarks-protocol.md). Plan A matched the [previous study's feature bytes](classifiers-results.md#reproduction-identifiers) and its initial weights for each seed. All nine fits produced distinct checkpoints. We checked the aggregate counts against the private predictions and masks. Only the [aggregate snapshot](../../apps/studio/resources/landmarks.json) travels with Studio.

| Item | SHA-256 |
| --- | --- |
| Development cache | `5d174ba4588fcacd7fd12ac11f94c548bcbb179a82c98aaa1990acac2c01178f` |
| Matched membership | `1c9c0b397ab14868230907b853e3a1935f00cb526540c719ff1dc943d51a77d7` |
| Frozen protocol | `988e3f549c92279b26f4e4b4ada7f00081b993e51cec7a46f184306938ea2544` |
| Validation report | `763d7c822228495774a5e3d2d9c196d1298b3be2006d6f414e844491753d2673` |
