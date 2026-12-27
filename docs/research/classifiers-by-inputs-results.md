# How much does the wrist path matter across classifiers?

**The ranking stayed the same.** Mamba led, CNN + Transformer came second and Dense + Attention came third for every input on both validation sets. Adding the image path improved all three models in all three runs. Switching from image coordinates to shoulder coordinates produced two ties and a small decline.

**Take Mamba with the image path to [browser testing](https://github.com/peterbucci/signlab-platform/issues/77). Keep Dense + Attention with the hand alone as the fallback.** The two Mamba wrist paths tied on shared clips. The image path needs just one hand tracker, covers every clip and uses 24,197 parameters. The live default stays unchanged.

## Nine combinations on the same 693 clips

Values are mean validation accuracy (%) over three fresh training runs per combination. Bold indicates the highest mean within each column. Dense is Dense + Attention.

| Model | Hand only | Wrist in image | Wrist from shoulders |
| --- | ---: | ---: | ---: |
| Dense | 95.91 | 97.07 | 97.07 |
| Mamba | **96.39** | **97.79** | **97.79** |
| CNN + Transformer | 96.10 | 97.69 | 97.50 |

[Explore the comparison in Studio](http://127.0.0.1:5180/#grid?pick=mamba-v1__A-image&ref=mamba-v1__A&set=matched) or follow the [local setup](../../apps/studio/README.md#compare-models-across-all-three-inputs).

- **The input choice made the larger difference.** The image path gained 1.15 to 1.59 percentage points over the same classifier with the hand alone. Changing classifiers on a fixed input moved the mean by at most 0.72 points.
- **The nearest competitor was close.** Mamba and CNN + Transformer with the image path differed by two correct predictions out of 2,079. Removing one signer could reverse that order. Mamba used 24,197 parameters against 59,141 for CNN + Transformer.
- **The wrist helped different signs across models.** For Dense, adding the image path increased Please recall by 4.34 points. Mamba already recognized Please more often using just the hand. Adding the image path to Mamba improved Hello by 2.88 points and Please by 0.91 points.
- **Accuracy and speed favor different options.** The selected Mamba took 11.64 ms per warmed CPU call at the median, compared with 5.62 ms for the fallback. Browser timing, gesture detection and end-to-end recognition still need measurement.

## What was compared

The [pre-fit commit](https://github.com/peterbucci/signlab-platform/commit/0baa96938e0c66004cef55c8958970719ed47a75) fixes the [design, thresholds and commands](classifiers-by-inputs-protocol.md). The models are the [#99 shortlist](classifiers-results.md), including the verified selective Mamba. Hand means corrected wrist-relative positions and velocities. Image adds the wrist's position and velocity within the camera frame. Shoulders measures the same path relative to the shoulder midpoint, scaled by shoulder width. Both paths add a validity bit.

All 27 runs used the same 2,475 training clips. Hand and Image supported all 2,488 training and 694 validation clips. Shoulders excluded 13 training clips and one Yes validation clip. We fit on the intersection and selected checkpoints on the 693 shared validation clips. Full results score all 694 clips, with that one missing input counted as a miss for Shoulders in each run. On the matched set, shoulder requirements also masked 12 additional time points in six validation clips. See [#76 coverage and missing streams](landmarks-results.md#which-inputs-were-available). No two-hand, forearm or detailed face model entered this grid.

Each row shows mean ± sample standard deviation, with correct counts in seed order 42, 43, 44. Repeating the same 693 clips gives 2,079 prediction opportunities. There were no failed or unavailable runs. All nine fresh Dense fits reproduced the selected epoch and predictions of their [#76 counterparts](landmarks-results.md).

| Model and input | Matched (%) | Full (%) | Matched correct by seed | Full misses |
| --- | ---: | ---: | ---: | ---: |
| Dense · Hand | 95.91 ± 1.48 | 95.92 ± 1.48 | 656 / 662 / 676 | 0 |
| Dense · Image | 97.07 ± 0.55 | 97.07 ± 0.55 | 670 / 671 / 677 | 0 |
| Dense · Shoulders | 97.07 ± 0.08 | 96.93 ± 0.08 | 673 / 673 / 672 | 3 |
| Mamba · Hand | 96.39 ± 0.52 | 96.40 ± 0.52 | 669 / 664 / 671 | 0 |
| Mamba · Image | 97.79 ± 0.73 | 97.79 ± 0.73 | 677 / 673 / 683 | 0 |
| Mamba · Shoulders | 97.79 ± 0.60 | 97.65 ± 0.60 | 679 / 673 / 681 | 3 |
| CNN + Transformer · Hand | 96.10 ± 0.25 | 96.11 ± 0.25 | 665 / 665 / 668 | 0 |
| CNN + Transformer · Image | 97.69 ± 0.63 | 97.69 ± 0.63 | 680 / 672 / 679 | 0 |
| CNN + Transformer · Shoulders | 97.50 ± 0.36 | 97.36 ± 0.36 | 676 / 673 / 678 | 3 |

### Does the ranking depend on who signs?

As an additional sensitivity check, we removed each of the eight validation signers in turn from the paired matched scores, keeping all fitted models fixed. The ranges below are minimum and maximum changes in percentage points across those eight omissions. This diagnostic did not affect selection.

| Comparison | All eight | Range after dropping one |
| --- | ---: | ---: |
| Hand, Mamba over CNN + Transformer | +0.289 | −0.109 to +0.666 |
| Image, Mamba over CNN + Transformer | +0.096 | −0.056 to +0.166 |
| Shoulders, Mamba over CNN + Transformer | +0.289 | 0.000 to +0.546 |
| Mamba Image over Dense Hand | +1.876 | +1.257 to +2.219 |

The nominated combination beat the fallback under every omission. Its small lead over CNN + Transformer on Image was sensitive to the signer mix. The [PopSign selection and credit](popsign-dataset.md) describe automatic quality checks and variant uncertainty. The original split had 31 training signers and eight different validation signers. Recording sessions are unknown. The same validation clips guided stopping and comparison. These are development estimates for five isolated gestures. The 722 provider test clips stayed sealed.

## Paired comparisons

A correction turns a wrong prediction or miss into a correct one. A regression loses a previously correct answer. Counts pool the same clips and seeds. Wins count seeds with higher matched accuracy. Changes in percentage points use unrounded counts. The matched spread is the sample standard deviation of three paired changes.

### Change the input and keep the model

| Comparison | Matched (pp) | Fixed / lost | Wins | Full (pp) | Full fixed / lost |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dense · Image vs Hand | +1.15 ± 0.95 | 41 / 17 | 3 | +1.15 | 41 / 17 |
| Dense · Shoulders vs Hand | +1.15 ± 1.56 | 42 / 18 | 2 | +1.01 | 42 / 21 |
| Dense · Shoulders vs Image | 0.00 ± 0.63 | 11 / 11 | 2 | -0.14 | 11 / 14 |
| Mamba · Image vs Hand | +1.39 ± 0.30 | 42 / 13 | 3 | +1.39 | 42 / 13 |
| Mamba · Shoulders vs Hand | +1.39 ± 0.08 | 40 / 11 | 3 | +1.25 | 40 / 14 |
| Mamba · Shoulders vs Image | 0.00 ± 0.29 | 8 / 8 | 1 | -0.14 | 8 / 11 |
| CNN + Transformer · Image vs Hand | +1.59 ± 0.58 | 56 / 23 | 3 | +1.59 | 56 / 23 |
| CNN + Transformer · Shoulders vs Hand | +1.39 ± 0.22 | 53 / 24 | 3 | +1.25 | 53 / 27 |
| CNN + Transformer · Shoulders vs Image | -0.19 ± 0.36 | 6 / 10 | 1 | -0.34 | 6 / 13 |

### Change the model and keep the input

| Comparison | Matched (pp) | Fixed / lost | Wins | Full (pp) | Full fixed / lost |
| --- | ---: | ---: | ---: | ---: | ---: |
| Hand · Mamba vs Dense | +0.48 ± 1.31 | 56 / 46 | 2 | +0.48 | 56 / 46 |
| Hand · CNN + Transformer vs Dense | +0.19 ± 1.24 | 54 / 50 | 2 | +0.19 | 54 / 50 |
| Hand · CNN + Transformer vs Mamba | -0.29 ± 0.38 | 44 / 50 | 1 | -0.29 | 44 / 50 |
| Image · Mamba vs Dense | +0.72 ± 0.38 | 40 / 25 | 3 | +0.72 | 40 / 25 |
| Image · CNN + Transformer vs Dense | +0.63 ± 0.71 | 34 / 21 | 3 | +0.62 | 34 / 21 |
| Image · CNN + Transformer vs Mamba | -0.10 ± 0.51 | 28 / 30 | 1 | -0.10 | 28 / 30 |
| Shoulders · Mamba vs Dense | +0.72 ± 0.66 | 35 / 20 | 2 | +0.72 | 35 / 20 |
| Shoulders · CNN + Transformer vs Dense | +0.43 ± 0.43 | 37 / 28 | 2 | +0.43 | 37 / 28 |
| Shoulders · CNN + Transformer vs Mamba | -0.29 ± 0.25 | 24 / 30 | 0 | -0.29 | 24 / 30 |

## What the models confused

Matched recall (%) uses the number of distinct clips in each heading. The full set adds only one Yes clip. Full counts and misses appear in the expanded matrices.

| Model and input | Hello (139) | No (143) | Please (146) | Thank you (132) | Yes (133) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dense · Hand | 96.88 | 98.37 | 89.04 | 98.23 | 97.49 |
| Dense · Image | 97.12 | 98.14 | 93.38 | 99.24 | 97.74 |
| Dense · Shoulders | 97.36 | 98.14 | 93.38 | 99.24 | 97.49 |
| Mamba · Hand | 94.72 | 97.20 | 94.75 | 97.73 | 97.74 |
| Mamba · Image | 97.60 | 97.90 | 95.66 | 98.99 | 99.00 |
| Mamba · Shoulders | 97.12 | 98.37 | 95.66 | 98.74 | 99.25 |
| CNN + Transformer · Hand | 94.96 | 97.67 | 92.69 | 97.73 | 97.74 |
| CNN + Transformer · Image | 96.40 | 98.60 | 95.43 | 99.75 | 98.50 |
| CNN + Transformer · Shoulders | 95.44 | 98.60 | 95.89 | 99.24 | 98.50 |

Compared with Dense Hand, Mamba Image got 39 more answers right. Please accounted for 29 of those. Across 438 Please predictions, the most common error remained Thank you, dropping from 41 to 14. No lost two correct answers out of 429. This comparison changes both the architecture and the inputs. The single-change tables above separate those effects.

| Model and input | Hello → Thank you | Thank you → Hello | Please → Thank you | Thank you → Please |
| --- | ---: | ---: | ---: | ---: |
| Dense · Hand | 7 | 2 | 41 | 4 |
| Dense · Image | 3 | 0 | 22 | 2 |
| Dense · Shoulders | 4 | 1 | 23 | 2 |
| Mamba · Hand | 13 | 5 | 16 | 4 |
| Mamba · Image | 4 | 1 | 14 | 2 |
| Mamba · Shoulders | 4 | 1 | 15 | 3 |
| CNN + Transformer · Hand | 6 | 4 | 18 | 4 |
| CNN + Transformer · Image | 3 | 0 | 13 | 1 |
| CNN + Transformer · Shoulders | 5 | 0 | 12 | 3 |

<details>
<summary>All confusion matrices across both sets</summary>

Rows are true signs, columns are predictions. Each cell gives matched / full counts pooled across three runs. A miss means no usable input.

| Model and input | True sign | Hello | No | Please | Thank you | Yes | Misses |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense · Hand | Hello | 404 / 404 | 0 / 0 | 1 / 1 | 7 / 7 | 5 / 5 | 0 / 0 |
| Dense · Hand | No | 1 / 1 | 422 / 422 | 2 / 2 | 0 / 0 | 4 / 4 | 0 / 0 |
| Dense · Hand | Please | 1 / 1 | 0 / 0 | 390 / 390 | 41 / 41 | 6 / 6 | 0 / 0 |
| Dense · Hand | Thank you | 2 / 2 | 1 / 1 | 4 / 4 | 389 / 389 | 0 / 0 | 0 / 0 |
| Dense · Hand | Yes | 4 / 4 | 6 / 6 | 0 / 0 | 0 / 0 | 389 / 392 | 0 / 0 |
| Dense · Image | Hello | 405 / 405 | 1 / 1 | 2 / 2 | 3 / 3 | 6 / 6 | 0 / 0 |
| Dense · Image | No | 0 / 0 | 421 / 421 | 1 / 1 | 0 / 0 | 7 / 7 | 0 / 0 |
| Dense · Image | Please | 1 / 1 | 1 / 1 | 409 / 409 | 22 / 22 | 5 / 5 | 0 / 0 |
| Dense · Image | Thank you | 0 / 0 | 0 / 0 | 2 / 2 | 393 / 393 | 1 / 1 | 0 / 0 |
| Dense · Image | Yes | 6 / 6 | 3 / 3 | 0 / 0 | 0 / 0 | 390 / 393 | 0 / 0 |
| Dense · Shoulders | Hello | 406 / 406 | 2 / 2 | 2 / 2 | 4 / 4 | 3 / 3 | 0 / 0 |
| Dense · Shoulders | No | 1 / 1 | 421 / 421 | 1 / 1 | 0 / 0 | 6 / 6 | 0 / 0 |
| Dense · Shoulders | Please | 0 / 0 | 2 / 2 | 409 / 409 | 23 / 23 | 4 / 4 | 0 / 0 |
| Dense · Shoulders | Thank you | 1 / 1 | 0 / 0 | 2 / 2 | 393 / 393 | 0 / 0 | 0 / 0 |
| Dense · Shoulders | Yes | 3 / 3 | 5 / 5 | 2 / 2 | 0 / 0 | 389 / 389 | 0 / 3 |
| Mamba · Hand | Hello | 395 / 395 | 1 / 1 | 3 / 3 | 13 / 13 | 5 / 5 | 0 / 0 |
| Mamba · Hand | No | 0 / 0 | 417 / 417 | 2 / 2 | 0 / 0 | 10 / 10 | 0 / 0 |
| Mamba · Hand | Please | 0 / 0 | 1 / 1 | 415 / 415 | 16 / 16 | 6 / 6 | 0 / 0 |
| Mamba · Hand | Thank you | 5 / 5 | 0 / 0 | 4 / 4 | 387 / 387 | 0 / 0 | 0 / 0 |
| Mamba · Hand | Yes | 3 / 3 | 4 / 4 | 1 / 1 | 1 / 1 | 390 / 393 | 0 / 0 |
| Mamba · Image | Hello | 407 / 407 | 1 / 1 | 2 / 2 | 4 / 4 | 3 / 3 | 0 / 0 |
| Mamba · Image | No | 2 / 2 | 420 / 420 | 1 / 1 | 0 / 0 | 6 / 6 | 0 / 0 |
| Mamba · Image | Please | 1 / 1 | 3 / 3 | 419 / 419 | 14 / 14 | 1 / 1 | 0 / 0 |
| Mamba · Image | Thank you | 1 / 1 | 0 / 0 | 2 / 2 | 392 / 392 | 1 / 1 | 0 / 0 |
| Mamba · Image | Yes | 1 / 1 | 0 / 0 | 3 / 3 | 0 / 0 | 395 / 398 | 0 / 0 |
| Mamba · Shoulders | Hello | 405 / 405 | 2 / 2 | 1 / 1 | 4 / 4 | 5 / 5 | 0 / 0 |
| Mamba · Shoulders | No | 0 / 0 | 422 / 422 | 2 / 2 | 0 / 0 | 5 / 5 | 0 / 0 |
| Mamba · Shoulders | Please | 0 / 0 | 1 / 1 | 419 / 419 | 15 / 15 | 3 / 3 | 0 / 0 |
| Mamba · Shoulders | Thank you | 1 / 1 | 0 / 0 | 3 / 3 | 391 / 391 | 1 / 1 | 0 / 0 |
| Mamba · Shoulders | Yes | 0 / 0 | 1 / 1 | 2 / 2 | 0 / 0 | 396 / 396 | 0 / 3 |
| CNN + Transformer · Hand | Hello | 396 / 396 | 2 / 2 | 9 / 9 | 6 / 6 | 4 / 4 | 0 / 0 |
| CNN + Transformer · Hand | No | 0 / 0 | 419 / 419 | 0 / 0 | 0 / 0 | 10 / 10 | 0 / 0 |
| CNN + Transformer · Hand | Please | 1 / 1 | 2 / 2 | 406 / 406 | 18 / 18 | 11 / 11 | 0 / 0 |
| CNN + Transformer · Hand | Thank you | 4 / 4 | 0 / 0 | 4 / 4 | 387 / 387 | 1 / 1 | 0 / 0 |
| CNN + Transformer · Hand | Yes | 1 / 1 | 8 / 8 | 0 / 0 | 0 / 0 | 390 / 393 | 0 / 0 |
| CNN + Transformer · Image | Hello | 402 / 402 | 2 / 2 | 3 / 3 | 3 / 3 | 7 / 7 | 0 / 0 |
| CNN + Transformer · Image | No | 0 / 0 | 423 / 423 | 0 / 0 | 0 / 0 | 6 / 6 | 0 / 0 |
| CNN + Transformer · Image | Please | 0 / 0 | 1 / 1 | 418 / 418 | 13 / 13 | 6 / 6 | 0 / 0 |
| CNN + Transformer · Image | Thank you | 0 / 0 | 0 / 0 | 1 / 1 | 395 / 395 | 0 / 0 | 0 / 0 |
| CNN + Transformer · Image | Yes | 4 / 4 | 2 / 2 | 0 / 0 | 0 / 0 | 393 / 396 | 0 / 0 |
| CNN + Transformer · Shoulders | Hello | 398 / 398 | 4 / 4 | 4 / 4 | 5 / 5 | 6 / 6 | 0 / 0 |
| CNN + Transformer · Shoulders | No | 0 / 0 | 423 / 423 | 1 / 1 | 0 / 0 | 5 / 5 | 0 / 0 |
| CNN + Transformer · Shoulders | Please | 0 / 0 | 1 / 1 | 420 / 420 | 12 / 12 | 5 / 5 | 0 / 0 |
| CNN + Transformer · Shoulders | Thank you | 0 / 0 | 0 / 0 | 3 / 3 | 393 / 393 | 0 / 0 | 0 / 0 |
| CNN + Transformer · Shoulders | Yes | 4 / 4 | 1 / 1 | 1 / 1 | 0 / 0 | 393 / 393 | 0 / 3 |

</details>

### Decision for [#78](https://github.com/peterbucci/signlab-platform/issues/78)

**Defer detailed facial tracking.** Mamba Image confused Hello with Thank you four times and the reverse once, compared with seven and two for Dense Hand. The larger residual is Please → Thank you. Neither result identifies a specific lip, brow or eye cue that would fix the error. The proposed D control had no usable clips and this review supplied no permission for a new detailed face pass. Keep that collection disabled. First examine whether wrist offsets to existing Pose mouth and nose points help on a sufficiently covered one-hand control. Image XY cannot establish motion toward the camera.

## Selection and browser handoff

The [frozen rule](classifiers-by-inputs-protocol.md#decision-for-77) requires a one-point matched gain, at least two seed wins, no full accuracy loss and no per-sign recall loss over two points on either set. The table checks every candidate against Dense Hand. The worst sign column gives the smallest recall change across both sets.

| Candidate vs Dense hand | Matched (pp) | Fixed / lost | Wins | Full (pp) | Worst sign (pp) | Passes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense · Image | +1.15 | 41 / 17 | 3 | +1.15 | no -0.23 | Yes |
| Dense · Shoulders | +1.15 | 42 / 18 | 2 | +1.01 | yes -0.75 | Yes |
| Mamba · Hand | +0.48 | 56 / 46 | 2 | +0.48 | hello -2.16 | No |
| Mamba · Image | +1.88 | 67 / 28 | 3 | +1.87 | no -0.47 | Yes |
| Mamba · Shoulders | +1.88 | 65 / 26 | 3 | +1.73 | no 0.00 | Yes |
| CNN + Transformer · Hand | +0.19 | 54 / 50 | 2 | +0.19 | hello -1.92 | No |
| CNN + Transformer · Image | +1.78 | 61 / 24 | 3 | +1.78 | hello -0.48 | Yes |
| CNN + Transformer · Shoulders | +1.59 | 62 / 29 | 3 | +1.44 | hello -1.44 | Yes |

The two Mamba paths and CNN + Transformer Image were within 0.25 points of the best qualifying mean. Fewer tracking streams favored the image paths. Parameter count broke the remaining tie. This differs from the fixed Dense comparison in #76, which used model time after input width. Here the image path was explicitly included before fitting.

For #77, verify feature order, validity flags and worker/browser parity. Measure the original browser default alongside the new single-hand reference and nominee. Both study candidates use one hand tracker. The Shoulders result gives no measured accuracy advantage to justify adding pose for these five signs. Keep the current browser default and existing model choices. These checkpoints remain offline until conversion and parity checks succeed. Device qualification (#17) and release approval (#33) are separate.

## Cost on the study computer

The 27 fits used 631 epochs and 19.3 summed training minutes. Fit includes validation and checkpoint writes. CPU sums process time across the three seeds. Memory is the largest process peak including the runtime. Keras size is the largest saved checkpoint including optimizer state. Each batch ran the three input plans concurrently on a shared Windows x64 Intel Core i9-14900HX, with two compute threads per process, TensorFlow 2.21.0 and Keras 3.13.2. Durations overlap.

The median and p95 pool warmed, single-clip model calls on all supported validation clips, 2,082 calls for Hand and Image and 2,079 for Shoulders. They exclude landmark extraction, preprocessing and browser overhead. Concurrency and machine load vary. Use these measurements only to describe this run.

| Model and input | Parameters | Keras (KiB) | Peak (MiB) | Fit (s) | CPU (s) | Median / p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense · Hand | 34,054 | 454 | 507 | 77.8 | 140.5 | 5.62 / 6.74 |
| Dense · Image | 34,694 | 461 | 512 | 75.0 | 137.8 | 5.83 / 8.38 |
| Dense · Shoulders | 34,694 | 461 | 511 | 87.3 | 155.0 | 5.49 / 7.79 |
| Mamba · Hand | 23,957 | 364 | 555 | 224.3 | 366.3 | 11.52 / 15.01 |
| Mamba · Image | 24,197 | 366 | 559 | 221.3 | 361.1 | 11.64 / 15.11 |
| Mamba · Shoulders | 24,197 | 366 | 559 | 232.0 | 376.7 | 11.03 / 14.57 |
| CNN + Transformer · Hand | 58,181 | 805 | 538 | 70.0 | 141.2 | 11.05 / 38.16 |
| CNN + Transformer · Image | 59,141 | 816 | 546 | 82.9 | 150.9 | 10.02 / 14.38 |
| CNN + Transformer · Shoulders | 59,141 | 816 | 545 | 86.4 | 153.5 | 9.80 / 14.36 |

<details>
<summary>All 27 fits and selected epochs</summary>

| Model and input | Seed | Matched (%) | Full (%) | Best / total epochs | Fit (s) | Wall (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense · Hand | 42 | 94.66 | 94.67 | 13 / 21 | 33.5 | 52.7 |
| Dense · Hand | 43 | 95.53 | 95.53 | 9 / 17 | 16.3 | 29.4 |
| Dense · Hand | 44 | 97.55 | 97.55 | 27 / 30 | 28.1 | 40.7 |
| Dense · Image | 42 | 96.68 | 96.69 | 16 / 24 | 36.2 | 55.4 |
| Dense · Image | 43 | 96.83 | 96.83 | 7 / 15 | 14.8 | 28.1 |
| Dense · Image | 44 | 97.69 | 97.69 | 17 / 25 | 24.0 | 37.3 |
| Dense · Shoulders | 42 | 97.11 | 96.97 | 27 / 30 | 40.8 | 59.5 |
| Dense · Shoulders | 43 | 97.11 | 96.97 | 21 / 29 | 26.0 | 38.8 |
| Dense · Shoulders | 44 | 96.97 | 96.83 | 13 / 21 | 20.5 | 34.5 |
| Mamba · Hand | 42 | 96.54 | 96.54 | 18 / 26 | 66.3 | 84.2 |
| Mamba · Hand | 43 | 95.82 | 95.82 | 22 / 30 | 78.3 | 98.1 |
| Mamba · Hand | 44 | 96.83 | 96.83 | 24 / 30 | 79.6 | 97.8 |
| Mamba · Image | 42 | 97.69 | 97.69 | 16 / 24 | 62.3 | 80.7 |
| Mamba · Image | 43 | 97.11 | 97.12 | 28 / 30 | 78.5 | 98.5 |
| Mamba · Image | 44 | 98.56 | 98.56 | 22 / 30 | 80.4 | 98.4 |
| Mamba · Shoulders | 42 | 97.98 | 97.84 | 25 / 30 | 74.3 | 91.2 |
| Mamba · Shoulders | 43 | 97.11 | 96.97 | 28 / 30 | 78.2 | 98.1 |
| Mamba · Shoulders | 44 | 98.27 | 98.13 | 24 / 30 | 79.5 | 97.7 |
| CNN + Transformer · Hand | 42 | 95.96 | 95.97 | 6 / 14 | 21.6 | 39.8 |
| CNN + Transformer · Hand | 43 | 95.96 | 95.97 | 6 / 14 | 19.9 | 43.6 |
| CNN + Transformer · Hand | 44 | 96.39 | 96.40 | 13 / 21 | 28.4 | 43.8 |
| CNN + Transformer · Image | 42 | 98.12 | 98.13 | 12 / 20 | 30.1 | 46.2 |
| CNN + Transformer · Image | 43 | 96.97 | 96.97 | 12 / 20 | 33.8 | 50.1 |
| CNN + Transformer · Image | 44 | 97.98 | 97.98 | 6 / 14 | 19.0 | 36.7 |
| CNN + Transformer · Shoulders | 42 | 97.55 | 97.41 | 12 / 20 | 30.4 | 46.5 |
| CNN + Transformer · Shoulders | 43 | 97.11 | 96.97 | 12 / 20 | 34.0 | 50.2 |
| CNN + Transformer · Shoulders | 44 | 97.84 | 97.69 | 8 / 16 | 22.0 | 39.1 |

</details>

## Reproducibility

The [aggregate used by Studio](../../apps/studio/resources/grid.json) includes per-seed confusion, recall, paired changes, costs and coverage. The worker verified all 27 saved checkpoints after reload. A separate recount from the masks and individual predictions reconciled all nine cells, all 22 pairs, both cohorts and the shortlist. Repeating the report on the original files reproduced its digest. The private source recordings, arrays, predictions and weights remain outside Git.

| Item | SHA-256 |
| --- | --- |
| #25 split receipt | `12f1fbd5240680990977a5216d813dc14d8d09c8f748a287878f17802d357eb5` |
| #100 protocol | `ca7c629061e1e8139403d8b0c4fccd425f950724e6b4778ad8aa79224b1f3769` |
| Aggregate report | `7a6c4b7b80adf33c4af15a78f2f25bcc5405f22b0fbe91226cd98c1795d5e596` |
